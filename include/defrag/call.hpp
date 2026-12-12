#pragma once
#include "defrag/worker.hpp"

namespace df {
// The read/write boundary to verify independently of sockets, CUDA and time.
// Every position denotes the next input, so a tail is [snapshot, frontier).
struct Barrier {
    uint64_t snapshot, source, target;
    explicit Barrier(uint64_t at) : snapshot(at), source(at), target(at) {}
    void published(uint64_t seq) {
        require(seq == source && source < UINT64_MAX, "noncontiguous source");
        ++source;
    }
    void verified(uint64_t seq) {
        require(seq == target && target < source, "noncontiguous replay");
        ++target;
    }
    bool ready(uint64_t next) const { return target > snapshot && target == source && source == next; }
};

struct MoveStats {
    std::string phase = "idle", error, source, target;
    uint64_t at = 0, replayed = 0, cut = 0, trial_misses = 0;
    double trial_wait_ms = 0, prepare_ms = 0, capture_ms = 0, copy_ms = 0, restore_ms = 0, total_ms = 0;
    size_t bytes = 0;
    std::string hash;
    bool retired = false;
};

// Owned by one event loop. Nothing in the migration thread can send audio to
// the caller. Its only route to publishing is promotion here at a boundary.
class Call {
    struct Flight;
    Position pos_;
    Lease active_;
    std::unique_ptr<Flight> flight_;

  public:
    explicit Call(Lease worker, std::string id, uint64_t seed, View initialization = {});
    ~Call();
    Call(const Call&) = delete;
    Call& operator=(const Call&) = delete;
    const Position& position() const { return pos_; }
    Device device() const { return active_->device(); }
    void begin(const std::string& destination, Connector connector = connect_worker);
    Step step(uint64_t seq, View input, const std::function<bool()>& permit = [] { return true; });
    // Called just after publishing so the capture can use the inter-frame gap.
    void after_publish();
    bool moving() const { return bool(flight_); }
    bool finished() const;
    MoveStats stats() const;
    MoveStats reap();
    void close();
};
} // namespace df
