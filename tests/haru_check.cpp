#include "defrag/model.hpp"
#include <algorithm>
#include <cmath>
#include <fstream>
#include <iostream>

int main(int argc, char** argv) try {
    using namespace df;
    require(argc >= 2, "haru-check /path/to/Haru-4B-Q8_0.gguf [gpu|cpu] [caller.pcm]");
    auto model = make_haru(argv[1], argc > 2 ? argv[2] : "gpu");
    auto job = model->start(42);
    std::ifstream stream(argc > 3 ? argv[3] : "", std::ios::binary);
    std::vector<Bytes> frames(24, Bytes(frame_bytes));
    for (size_t i = 0; i < frames.size(); ++i) {
        if (argc > 3) {
            stream.read(reinterpret_cast<char*>(frames[i].data()), frame_bytes);
        } else {
            for (size_t j = 0; j < frame_samples; ++j) {
                int16_t x = static_cast<int16_t>(4000 * std::sin(0.1 * (i * frame_samples + j)));
                std::memcpy(frames[i].data() + 2 * j, &x, 2);
            }
        }
    }
    for (size_t i = 0; i < 9; ++i)
        job->step(frames[i]);
    auto t = Clock::now();
    auto checkpoint = job->save();
    std::cout << "capture_ms=" << ms_since(t) << " bytes=" << checkpoint.bytes.size() << std::endl;
    std::vector<Bytes> expected;
    for (size_t i = 9; i < frames.size(); ++i)
        expected.push_back(job->step(frames[i]));
    auto final_hash = sha256(job->save().bytes);
    job.reset();
    t = Clock::now();
    auto resumed = model->restore(checkpoint.bytes, 9);
    std::cout << "restore_ms=" << ms_since(t) << std::endl;
    require(std::ranges::equal(resumed->save().bytes, checkpoint.bytes), "state not identical after restore");
    t = Clock::now();
    for (size_t i = 9; i < frames.size(); ++i)
        require(resumed->step(frames[i]) == expected[i - 9], "continuation differs");
    std::cout << "step_mean_ms=" << ms_since(t) / expected.size() << std::endl;
    require(sha256(resumed->save().bytes) == final_hash, "final hidden state differs");
    std::cout << "Verified 15 outputs and final state " << hex(final_hash) << std::endl;
    // Occupy a second slot while the restored job remains resident. Start
    // and tear down another sampler, then exercise both slots interleaved.
    t = Clock::now();
    auto other = model->start(23);
    std::cout << "other_start_ms=" << ms_since(t) << std::endl;
    auto other_initial = other->save();
    std::vector<Bytes> second;
    for (size_t i = 0; i < 10; ++i)
        second.push_back(other->step(frames[23 - i]));
    auto second_hash = sha256(other->save().bytes);
    other.reset();
    other = model->restore(other_initial.bytes, 0);
    resumed.reset();
    resumed = model->restore(checkpoint.bytes, 9);
    for (size_t i = 0; i < expected.size(); ++i) {
        require(resumed->step(frames[9 + i]) == expected[i], "slot 1 differs");
        if (i < second.size()) require(other->step(frames[23 - i]) == second[i], "slot 2 differs");
    }
    require(sha256(resumed->save().bytes) == final_hash && sha256(other->save().bytes) == second_hash,
            "interleaving changed the final state");
    std::cout << "Verified both co-resident jobs, independent outputs and hidden states" << std::endl;
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
