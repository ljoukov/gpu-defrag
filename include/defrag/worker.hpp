#pragma once
#include "defrag/model.hpp"

#include <functional>
#include <stop_token>

namespace df {
struct Position {
    std::string job;
    uint64_t epoch = 0;
    uint64_t next = 0;
    bool operator==(const Position&) const = default;
};

struct Step {
    Bytes output;
    double compute_ms;
};

struct Transfer {
    size_t bytes = 0;
    std::string digest;
    double pull_ms = 0;
    double push_ms = 0;
};

// A ticket names a frozen, one-use snapshot. Its transfer function is safe to
// run on a different thread while the source processes more live steps.
struct Worker;
struct Ticket {
    Position at;
    size_t size;
    std::function<Transfer(Worker&)> copy;
};

struct Worker {
    virtual ~Worker() = default;
    virtual Device device() const = 0;
    virtual void start(const Position& pos, uint64_t seed, View initialization = {}) = 0;
    virtual Step step(const Position& pos, View input) = 0;
    virtual Ticket freeze(const Position& pos) = 0;
    virtual void release(const Position& pos) = 0;
};
using Lease = std::unique_ptr<Worker>;
using Connector = std::function<Lease(const std::string& origin, std::stop_token cancel)>;
Lease connect_worker(const std::string& origin, std::stop_token cancel = {});
void serve_worker(uint16_t port, Model& model, unsigned capacity);
} // namespace df
