#pragma once
#include "defrag/bytes.hpp"
#include <memory>

namespace df {
// A frozen byte sequence can outlive the job which created it. Keep the
// backing allocation alive across the async relay without forcing a CPU copy.
struct Snapshot {
    std::shared_ptr<const void> storage;
    View bytes;
    static Snapshot own(Bytes data) {
        auto buf = std::make_shared<Bytes>(std::move(data));
        return {buf, *buf};
    }
    Bytes copy() const { return {bytes.begin(), bytes.end()}; }
};

// A job has no external effects. Only the call router can publish an output.
// At a step boundary the application state, including randomness, is complete.
struct Job {
    virtual ~Job() = default;
    virtual Bytes step(View input) = 0;
    virtual Snapshot save() const = 0;
};
struct Device {
    std::string model; // weights + checkpoint schema + configuration
    std::string kind;  // hardware description
    std::string id;    // physical CUDA UUID or explicitly labeled test process
};
struct Model {
    virtual ~Model() = default;
    virtual Device device() const = 0;
    virtual std::unique_ptr<Job> start(uint64_t seed, View initialization = {}) = 0;
    virtual std::unique_ptr<Job> restore(View snapshot, uint64_t next) = 0;
};

constexpr size_t max_state = 512ull << 20;
constexpr size_t max_init = 512 << 10;
constexpr size_t max_step = 128 << 10;
constexpr size_t frame_samples = 3200;
constexpr size_t frame_bytes = 2 * frame_samples;
constexpr int sample_rate = 24000;
constexpr double period_ms = 1000.0 * frame_samples / sample_rate;

struct Voice {
    uint32_t token;
    std::string text;
    View pcm;
    Bytes encode() const;
    static Voice decode(View data);
};

std::unique_ptr<Model> make_echo();
std::unique_ptr<Model> make_haru(const std::string& path, const std::string& device);
} // namespace df
