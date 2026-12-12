#include "defrag/model.hpp"

#include <algorithm>
#include <bit>

namespace df {
Bytes Voice::encode() const {
    require(pcm.size() == frame_bytes, "bad audio frame");
    Writer w(frame_bytes + text.size() + 8);
    w.u32(token);
    w.str(text);
    w.raw(pcm);
    return w.take();
}
Voice Voice::decode(View data) {
    Reader r(data);
    Voice value{r.u32(), r.str(), r.raw(frame_bytes)};
    r.finish();
    return value;
}

namespace {
// Deterministic test adapter. The feedback delay spans three frame boundaries.
// A cold restart or lost input will change the output even with a quiet mic.
class Echo final : public Job {
    static constexpr size_t delay = 7631;
    std::array<int16_t, delay> ring_{};
    size_t pos_ = 0;
    uint64_t random_, next_ = 0;

  public:
    explicit Echo(uint64_t seed) : random_(seed) {}
    Echo(View state, uint64_t next) {
        Reader r(state);
        require(r.str() == "echo1", "wrong echo state");
        next_ = r.u64();
        require(next_ == next, "echo sequence mismatch");
        pos_ = r.u32();
        require(pos_ < delay, "bad echo cursor");
        random_ = r.u64();
        auto data = r.raw(sizeof(ring_));
        std::memcpy(ring_.data(), data.data(), data.size());
        r.finish();
    }
    Bytes step(View input) override {
        require(input.size() == frame_bytes, "expected 3200 signed samples");
        static_assert(std::endian::native == std::endian::little);
        Bytes output(frame_bytes);
        for (size_t i = 0; i < input.size(); i += 2) {
            int16_t x;
            std::memcpy(&x, input.data() + i, sizeof(x));
            random_ = random_ * 6364136223846793005ULL + 1;
            int sample = int(x) * 3 / 4 + ring_[pos_] / 4 + int(random_ >> 62) - 2;
            auto y = static_cast<int16_t>(std::clamp(sample, -32768, 32767));
            ring_[pos_] = y;
            pos_ = (pos_ + 1) % delay;
            std::memcpy(output.data() + i, &y, sizeof(y));
        }
        return Voice{static_cast<uint32_t>(next_++), "", output}.encode();
    }
    Snapshot save() const override {
        Writer w;
        w.str("echo1");
        w.u64(next_);
        w.u32(pos_);
        w.u64(random_);
        w.raw({reinterpret_cast<const uint8_t*>(ring_.data()), sizeof(ring_)});
        return Snapshot::own(w.take());
    }
};
class EchoModel final : public Model {
    std::string id_ = "test-" + random_id();

  public:
    Device device() const override { return {"echo1", "CPU echo", id_}; }
    std::unique_ptr<Job> start(uint64_t seed, View init) override {
        require(init.empty(), "echo does not accept a voice");
        return std::make_unique<Echo>(seed);
    }
    std::unique_ptr<Job> restore(View data, uint64_t next) override {
        return std::make_unique<Echo>(data, next);
    }
};
} // namespace
std::unique_ptr<Model> make_echo() {
    return std::make_unique<EchoModel>();
}
} // namespace df
