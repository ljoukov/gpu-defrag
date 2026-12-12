// Only this translation unit knows the model's mutable state or ggml layout.
#include "backend.h"
#include "defrag/model.hpp"
#include "haru/dialogue.h"
#include "haru/layout.h"

#include <algorithm>
#include <atomic>
#include <bit>
#include <cmath>
#include <dlfcn.h>
#include <iostream>
#include <sstream>

namespace {
using namespace df;
using namespace haru;
static_assert(std::endian::native == std::endian::little && sizeof(float) == 4);
constexpr int64_t steps = 4500; // 10 minutes at 7.5 Hz, plus the initial prefill
constexpr auto revision = "haru4/q8/1b4b06c/state2/en1";
constexpr auto weights = "c372a527e63ca4251429a48863535b8bca03ebd6f414bbf31f28a9d175349934";

std::string gpu_uuid() {
    // CUDA device 0 is the single GPU attached to this worker. Check the driver
    // identity, since both guests will call their own device "CUDA0".
    static void* lib = dlopen("libcuda.so.1", RTLD_LOCAL | RTLD_NOW);
    require(lib, "CUDA driver missing");
    auto init = reinterpret_cast<int (*)(unsigned)>(dlsym(lib, "cuInit"));
    auto get = reinterpret_cast<int (*)(int*, int)>(dlsym(lib, "cuDeviceGet"));
    struct UUID {
        uint8_t bytes[16];
    } uuid{};
    auto identify = reinterpret_cast<int (*)(UUID*, int)>(dlsym(lib, "cuDeviceGetUuid"));
    int device = 0;
    require(init && get && identify && !init(0) && !get(&device, 0) && !identify(&uuid, device),
            "missing GPU UUID");
    auto id = hex(uuid.bytes);
    return "GPU-" + id.substr(0, 8) + "-" + id.substr(8, 4) + "-" + id.substr(12, 4) + "-" +
           id.substr(16, 4) + "-" + id.substr(20);
}

DialogueSettings settings(const ModelFile& file) {
    auto opts = file_dialogue_settings(file);
    opts.max_frames = steps + 1;
    return opts;
}

constexpr size_t max_reference_frames = 1350; // 180 seconds of Haru at 7.5 Hz
struct Speaker {
    uint32_t frames = 0;
    int64_t quietest = -1;
    std::vector<float> means;
    Speaker(const ModelFile& m, View initialization) {
        if (initialization.empty()) return;
        Reader r(initialization);
        require(r.str(32) == "haru-ref/1" && r.str(64) == m.str("haru.codec.sha256"),
                "incompatible speaker codec");
        auto dim = r.u32();
        frames = r.u32();
        quietest = static_cast<int64_t>(r.u32()) - 1;
        require(dim == m.u32("haru.latent_dim") && frames >= 22 && frames <= max_reference_frames &&
                    quietest < frames,
                "invalid reference dimensions");
        auto data = r.raw(size_t(dim) * frames * sizeof(float));
        r.finish();
        means.resize(size_t(dim) * frames);
        std::memcpy(means.data(), data.data(), data.size());
        for (float x : means)
            require(std::isfinite(x) && std::abs(x) < 10000, "invalid speaker latent");
    }
};

std::vector<int32_t> prompt(const ModelFile& file, const Dialogue& d, bool reference) {
    if (reference) {
        auto card = render_card(
            file, "en",
            {{"name", "Haru"},
             {"backchannel", "mid"},
             {"persona", "A friendly, curious English speaker who enjoys travelling and cooking."},
             {"situation", "You are chatting on the phone in English."}});
        return card_ids(file, d.tokenizer(), d.added(), card);
    }
    auto card = render_card(
        file, "en",
        {{"name", "Haru"},
         {"gender", "female"},
         {"backchannel", "mid"},
         {"persona",
          "An easygoing, curious English speaker. She enjoys telling short stories, travelling and cooking."},
         {"situation", "You are chatting on the phone in English."}});
    return card_ids(file, d.tokenizer(), d.added(), card);
}

// A rectangle describes only live bytes. V has the time dimension first,
// so copying a contiguous prefix of backing storage would silently lose data.
struct Slice {
    ggml_tensor* tensor;
    size_t width, count, stride;
    size_t size() const { return width * count; }
    void read(uint8_t* out) const {
        if (count == 1)
            ggml_backend_tensor_get(tensor, out, 0, width);
        else
            ggml_backend_tensor_get_2d(tensor, out, 0, width, count, stride, width);
    }
    void write(const uint8_t* in) const {
        if (count == 1)
            ggml_backend_tensor_set(tensor, in, 0, width);
        else
            ggml_backend_tensor_set_2d(tensor, in, 0, width, count, stride, width);
    }
};

std::vector<Slice> layout(Codec& codec, Qwen35Decoder& decoder) {
    std::vector<ggml_tensor*> recurrent, keys, values;
    decoder.migration_state(recurrent, keys, values);
    std::vector<Slice> result;
    auto whole = [&](ggml_tensor* t) {
        require(ggml_is_contiguous(t) && t->type == GGML_TYPE_F32, "incompatible recurrent layout");
        result.push_back({t, ggml_nbytes(t), 1, ggml_nbytes(t)});
    };
    for (auto* t : codec.migration_state())
        whole(t);
    for (auto* t : recurrent)
        whole(t);
    size_t rows = decoder.n_past();
    for (auto* t : keys) {
        require(rows <= size_t(t->ne[1]) && ggml_is_contiguous(t), "incompatible key cache");
        result.push_back({t, rows * t->nb[1], size_t(t->ne[2]), t->nb[2]});
    }
    for (auto* t : values) {
        require(rows <= size_t(t->ne[0]) && ggml_is_contiguous(t), "incompatible value cache");
        result.push_back({t, rows * t->nb[0], size_t(t->ne[1] * t->ne[2]), t->nb[1]});
    }
    return result;
}
// One reusable, page-locked staging allocation per model. Warm it along
// with the model so neither page faults nor a growing vector's zero-fill
// delay the next published frame. The transfer owns an immutable borrow.
// A concurrent snapshot never overwrites a borrow still in flight.
struct Staging {
    std::unique_ptr<ggml_backend_buffer, decltype(&ggml_backend_buffer_free)> buffer{
        nullptr, ggml_backend_buffer_free};
    std::atomic_bool borrowed{false};
    bool prepared = false;

    void prepare(ggml_backend_t backend, const std::vector<Slice>& regions) {
        prepared = true;
        auto type = ggml_backend_dev_host_buffer_type(ggml_backend_get_device(backend));
        if (!type) return;
        // Allow for a voice reference after a warm-up with no reference.
        // This pinned model uses 65,536 bytes of KV per additional row.
        size_t capacity = (2 << 20) + max_reference_frames * 65536;
        for (auto& region : regions)
            capacity += ggml_nbytes(region.tensor);
        if (capacity > max_state) return;
        buffer.reset(ggml_backend_buft_alloc_buffer(type, capacity));
        if (!buffer) return;
        auto ptr = ggml_backend_buffer_get_base(buffer.get());
        require(ptr && ggml_backend_buffer_is_host(buffer.get()), "invalid host staging buffer");
        std::memset(ptr, 0, capacity);
        std::cerr << "Checkpoint staging " << ggml_backend_buffer_name(buffer.get()) << " " << capacity
                  << " bytes" << std::endl;
    }

    static std::shared_ptr<uint8_t> acquire(const std::shared_ptr<Staging>& pool, size_t size) {
        if (pool->buffer && size <= ggml_backend_buffer_get_size(pool->buffer.get()) &&
            !pool->borrowed.exchange(true, std::memory_order_acquire)) {
            auto ptr = static_cast<uint8_t*>(ggml_backend_buffer_get_base(pool->buffer.get()));
            return {ptr, [pool](uint8_t*) { pool->borrowed.store(false, std::memory_order_release); }};
        }
        return {new uint8_t[size], std::default_delete<uint8_t[]>()};
    }
};
} // namespace

namespace haru {
// The narrow friend declared by patches/haru-state.patch. We never serialize
// memory addresses, inactive cache space, scratch graphs or model weights.
struct Migration {
    static void prepare(Dialogue& d, Staging& pool) {
        if (!pool.prepared) pool.prepare(d.backend_, layout(d.codec_, d.decoder_));
    }
    static df::Snapshot capture(Dialogue& d, const SeededRandomness& random,
                                const std::shared_ptr<Staging>& pool, uint32_t reference_frames) {
        df::Writer head;
        head.str(revision);
        head.u32(reference_frames);
        head.u64(d.frames_);
        head.u64(d.decoder_.n_past());
        head.u32(d.token_);
        for (float x : d.latent_last_)
            head.u32(std::bit_cast<uint32_t>(x));
        std::ostringstream rng;
        rng.imbue(std::locale::classic());
        rng << random.rng_;
        head.str(rng.str());
        auto tokens = [&](const std::vector<int32_t>& list) {
            head.u32(list.size());
            for (auto token : list)
                head.u32(token);
        };
        tokens(d.dry_->history_);
        tokens(d.detokenizer_->pending_);
        head.u8(d.detokenizer_->in_gap_);
        auto regions = layout(d.codec_, d.decoder_);
        auto header = head.take();
        auto offset = header.size();
        size_t size = offset;
        for (const auto& region : regions)
            size += region.size();
        df::require(size <= df::max_state, "checkpoint exceeds limit");
        auto storage = Staging::acquire(pool, size);
        std::memcpy(storage.get(), header.data(), header.size());
        ggml_backend_synchronize(d.backend_);
        for (const auto& region : regions) {
            region.read(storage.get() + offset);
            offset += region.size();
        }
        return {storage, {storage.get(), size}};
    }

    static uint32_t install(Dialogue& d, SeededRandomness& random, df::View bytes, uint64_t next) {
        df::Reader r(bytes);
        df::require(r.str() == revision, "incompatible Haru schema");
        const auto reference_frames = r.u32();
        df::require(!reference_frames || (reference_frames >= 22 && reference_frames <= max_reference_frames),
                    "invalid reference length");
        df::require(next <= steps && r.u64() == next + 1, "Haru sequence mismatch");
        const auto rows = r.u64();
        const auto prefill = prompt(d.m_, d, reference_frames != 0).size() + reference_frames;
        df::require(rows == prefill + next, "inconsistent attention position");
        d.frames_ = next + 1;
        d.settings_ = settings(d.m_);
        d.head_.set_guidance(d.settings_.guidance);
        d.must_speak_ = false;
        const auto vocab = d.m_.u32("haru.text.vocab_size");
        auto token = [&]() {
            auto value = r.u32();
            df::require(value < vocab, "invalid token");
            return int32_t(value);
        };
        d.token_ = token();
        d.latent_last_.resize(d.latent_);
        for (float& x : d.latent_last_)
            x = std::bit_cast<float>(r.u32());
        std::istringstream rng(r.str(16384));
        rng.imbue(std::locale::classic());
        df::require(bool(rng >> random.rng_), "invalid random state");
        d.dry_ =
            std::make_unique<Dry>(d.dry_config_, std::vector<int32_t>{d.ids_.pad, d.ids_.eop, d.ids_.eos});
        const auto history = r.u32();
        df::require(history <= next + 1, "invalid DRY history");
        for (size_t i = 0; i < history; ++i)
            d.dry_->update(token());
        d.detokenizer_ =
            std::make_unique<StreamDetokenizer>(*d.tokenizer_, std::vector<int32_t>{d.ids_.pad, d.ids_.eop});
        const auto pending = r.u32();
        df::require(pending <= next + 1, "invalid UTF-8 state");
        for (size_t i = 0; i < pending; ++i)
            d.detokenizer_->pending_.push_back(token());
        d.detokenizer_->in_gap_ = r.u8() != 0;
        // Restore a fresh instance without running the prompt or any historic audio.
        d.decoder_.start(prefill + d.settings_.max_frames);
        d.decoder_.advance(rows);
        for (const auto& region : layout(d.codec_, d.decoder_))
            region.write(r.raw(region.size()).data());
        r.finish();
        ggml_backend_synchronize(d.backend_);
        return reference_frames;
    }
};
} // namespace haru

namespace df {
namespace {
// Building the BPE vocabulary for every restore blocks the other sessions
// using the device. Its lookup tables are immutable for this model. The
// streaming detokenizer, sampler and every tensor remain private to a job.
struct Shared {
    std::shared_ptr<const Qwen2Tokenizer> tokenizer;
    std::shared_ptr<Staging> staging = std::make_shared<Staging>();
};

class HaruJob final : public Job {
    mutable haru::Dialogue session_;
    haru::SeededRandomness random_;
    std::shared_ptr<Staging> staging_;
    uint32_t reference_frames_ = 0;

  public:
    HaruJob(const ModelFile& file, ggml_backend_t backend, const Shared& shared, uint64_t seed,
            View initialization)
        : session_(file, backend, nullptr, shared.tokenizer), random_(seed), staging_(shared.staging) {
        // Listen first. Haru's initial prompt frame primes the model and codec.
        Speaker speaker(file, initialization);
        reference_frames_ = speaker.frames;
        session_.start(prompt(file, session_, reference_frames_ != 0), speaker.means, speaker.quietest,
                       settings(file), random_);
        haru::Migration::prepare(session_, *staging_);
    }
    HaruJob(const ModelFile& file, ggml_backend_t backend, const Shared& shared, View data, uint64_t next)
        : session_(file, backend, nullptr, shared.tokenizer), random_(0), staging_(shared.staging) {
        reference_frames_ = haru::Migration::install(session_, random_, data, next);
        haru::Migration::prepare(session_, *staging_);
    }
    Snapshot save() const override {
        return haru::Migration::capture(session_, random_, staging_, reference_frames_);
    }
    Bytes step(View input) override {
        require(input.size() == frame_bytes, "wrong PCM frame length");
        std::vector<float> x(frame_samples);
        for (size_t i = 0; i < x.size(); ++i) {
            int16_t val;
            std::memcpy(&val, input.data() + 2 * i, 2);
            x[i] = val / 32768.0f;
        }
        auto y = session_.step(x, random_);
        require(y.audio.size() == frame_samples, "wrong model output length");
        Bytes pcm(frame_bytes);
        for (size_t i = 0; i < x.size(); ++i) {
            require(std::isfinite(y.audio[i]), "nonfinite audio from GPU");
            auto val = static_cast<int16_t>(std::lrint(y.audio[i] * 32767.0f));
            std::memcpy(pcm.data() + 2 * i, &val, 2);
        }
        return Voice{static_cast<uint32_t>(y.token), std::move(y.text), pcm}.encode();
    }
};

class HaruModel final : public Model {
    std::unique_ptr<ggml_backend, decltype(&ggml_backend_free)> backend_;
    std::unique_ptr<ModelFile> file_;
    Device device_;
    Shared shared_;

  public:
    HaruModel(const std::string& path, const std::string& name)
        : backend_(init_backend(name), ggml_backend_free) {
        auto* dev = ggml_backend_get_device(backend_.get());
        std::string api = ggml_backend_name(backend_.get());
        device_ = {std::string(revision) + "/" + weights, ggml_backend_dev_description(dev),
                   api.starts_with("CUDA") ? gpu_uuid() : "local-" + api};
        std::cerr << "Device " << api << " " << device_.kind << " " << device_.id << std::endl;
        require(file_hash(path) == weights, "Haru-4B Q8_0 SHA-256 mismatch");
        file_ = std::make_unique<ModelFile>(path, backend_.get(), haru::model_layout);
        shared_.tokenizer = haru::Dialogue::load_tokenizer(*file_);
    }
    Device device() const override { return device_; }
    std::unique_ptr<Job> start(uint64_t seed, View initialization) override {
        return std::make_unique<HaruJob>(*file_, backend_.get(), shared_, seed, initialization);
    }
    std::unique_ptr<Job> restore(View data, uint64_t next) override {
        return std::make_unique<HaruJob>(*file_, backend_.get(), shared_, data, next);
    }
};
} // namespace
std::unique_ptr<Model> make_haru(const std::string& path, const std::string& device) {
    return std::make_unique<HaruModel>(path, device);
}
} // namespace df
