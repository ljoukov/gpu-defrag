#include "defrag/worker.hpp"
#include <iostream>

int main() try {
    using namespace df;
    std::unique_ptr<Model> model;
    auto t = Clock::now();
    if (env("DF_MODEL", "echo") == "echo")
        model = make_echo();
    else {
#ifdef DF_HARU
        require(env("DF_MODEL") == "haru", "unknown model");
        model = make_haru(env("DF_WEIGHTS", "/tmp/haru.gguf"), env("DF_DEVICE", "gpu"));
        if (!env("K_SERVICE").empty()) require(model->device().id.starts_with("GPU-"), "CUDA GPU required");
        auto warm = model->start(1);
        warm->step(Bytes(frame_bytes));
        warm->step(Bytes(frame_bytes));
#else
        throw std::runtime_error("build with -DDEFRAG_HARU=ON first");
#endif
    }
    std::cerr << "Model ready in " << ms_since(t) << " ms on " << model->device().kind << std::endl;
    serve_worker(std::stoi(env("PORT", "8101")), *model, std::stoul(env("DF_SLOTS", "1")));
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
