// Local reference preparation needs the Haru codec encoder only.
#include "backend.h"
#include "defrag/bytes.hpp"
#include "haru/layout.h"
#include "haru/voice-file.h"
#include <cmath>
#include <fstream>
#include <iostream>
#include <memory>

namespace {
using namespace df;
void ranges(const char* path) {
    start_ggml();
    ggml_context* raw = nullptr;
    std::unique_ptr<gguf_context, decltype(&gguf_free)> gguf(gguf_init_from_file(path, {true, &raw}),
                                                             gguf_free);
    std::unique_ptr<ggml_context, decltype(&ggml_free)> metadata(raw, ggml_free);
    require(gguf && metadata, "invalid GGUF header");
    size_t start = SIZE_MAX, end = 0, bytes = 0;
    auto base = gguf_get_data_offset(gguf.get());
    for (int64_t i = 0; i < gguf_get_n_tensors(gguf.get()); ++i) {
        std::string_view name = gguf_get_tensor_name(gguf.get(), i);
        if (!name.starts_with("codec.enc.")) continue;
        auto at = base + gguf_get_tensor_offset(gguf.get(), i);
        size_t n = gguf_get_tensor_size(gguf.get(), i);
        start = std::min(start, at);
        end = std::max(end, at + n);
        bytes += n;
    }
    require(start < end, "missing codec");
    ModelFile model(path, haru::model_layout);
    std::cout << base << " " << start << " " << end - 1 << " " << bytes << " "
              << model.size("haru.latent_dim") << "\n";
}
} // namespace
int main(int argc, char** argv) try {
    using namespace df;
    if (argc == 3 && std::string_view(argv[1]) == "--ranges") {
        ranges(argv[2]);
        return 0;
    }
    require(argc == 6, "haru-voice model.gguf recording.wav speaker.gguf speaker.dfv cpu|gpu");
    std::unique_ptr<ggml_backend, decltype(&ggml_backend_free)> device(init_backend(argv[5]),
                                                                       ggml_backend_free);
    auto start = Clock::now();
    haru::make_voice_file(argv[1], argv[2], argv[3], device.get());
    const ModelFile model(argv[1], haru::model_layout);
    haru::Codec codec(model, device.get());
    auto voice = haru::load_voice(model, codec, device.get(), argv[3]);
    auto dim = model.size("haru.latent_dim");
    Writer w;
    w.str("haru-ref/1");
    w.str(model.str("haru.codec.sha256"));
    w.u32(dim);
    w.u32(voice.means.size() / dim);
    w.u32(voice.quietest + 1);
    for (float v : voice.means)
        require(std::isfinite(v), "invalid speaker latent");
    w.raw({reinterpret_cast<const uint8_t*>(voice.means.data()), voice.means.size() * sizeof(float)});
    auto data = w.take();
    std::ofstream out(argv[4], std::ios::binary);
    out.write(reinterpret_cast<const char*>(data.data()), data.size());
    out.close();
    require(bool(out), "writing voice failed");
    std::cout << "Prepared " << voice.means.size() / dim << " frames, " << data.size() << " bytes in "
              << ms_since(start) << " ms\n";
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
