#include "defrag/call.hpp"

#include <algorithm>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <optional>
#include <thread>

namespace df {
namespace {
constexpr size_t max_tail = 225; // 30 s of voice, also bounded by bytes
constexpr size_t max_journal_bytes = 8 << 20;
constexpr size_t max_trial_misses = 4;
struct Entry {
    uint64_t seq;
    Bytes input;
    Digest expected;
};
} // namespace

struct Call::Flight {
    mutable std::mutex mu;
    std::condition_variable cv;
    MoveStats stats;
    const Time requested = Clock::now();
    std::optional<Ticket> snapshot;
    std::optional<Barrier> barrier;
    std::deque<Entry> journal;
    size_t buffered = 0;
    bool cancelled = false, complete = false, prepared = false;
    std::optional<Bytes> trial;
    std::optional<Digest> deferred;
    std::optional<Step> answer;
    // candidate is populated only when the copier is waiting on cv. On commit
    // the thread receives the *old* lease and releases it off the audio path.
    Lease candidate, old;
    Position old_pos;
    std::stop_source stop;
    std::thread thread;

    Flight(const std::string& origin, const Device& source, Connector connect) {
        stats.phase = "preparing";
        stats.source = source.id;
        thread = std::thread([this, origin, source, connect = std::move(connect)] {
            try {
                run(origin, source, connect);
            } catch (const std::exception& e) {
                std::lock_guard lock(mu);
                if (stats.cut) {
                    stats.phase = "committed";
                    stats.error = std::string("release not acknowledged: ") + e.what();
                } else if (!cancelled) {
                    fail(e.what());
                }
            }
            std::lock_guard lock(mu);
            complete = true;
        });
    }

    ~Flight() {
        {
            std::lock_guard lock(mu);
            // A committed target is now the primary. Its token must never
            // be signalled, even when this migration record gets destroyed.
            if (!stats.cut) stop.request_stop();
            cancelled = true;
            cv.notify_one();
        }
        thread.join();
    }

    // Caller holds mu for each transition. Blocking RPCs always run unlocked.
    void fail(std::string message) {
        cancelled = true;
        stop.request_stop();
        stats.error = std::move(message);
        stats.phase = "aborted";
        stats.total_ms = ms_since(requested);
        cv.notify_one();
    }

    void run(const std::string& origin, const Device& source, const Connector& connect) {
        auto target = connect(origin, stop.get_token());
        const auto dev = target->device();
        require(dev.model == source.model, "different model, configuration or snapshot version");
        require(dev.id != source.id, "same physical device");
        std::unique_lock lock(mu);
        if (cancelled) return;
        stats.target = dev.id;
        stats.prepare_ms = ms_since(requested);
        stats.phase = "ready";
        prepared = true;
        cv.wait(lock, [&] { return cancelled || snapshot.has_value(); });
        if (cancelled) return;

        auto ticket = std::move(*snapshot);
        auto cursor = ticket.at;
        ++cursor.epoch;
        lock.unlock();
        auto receipt = ticket.copy(*target);
        require(receipt.bytes == ticket.size, "incomplete receipt");
        lock.lock();
        if (cancelled) return;
        stats.copy_ms = receipt.pull_ms;
        stats.restore_ms = receipt.push_ms;
        stats.hash = receipt.digest;
        stats.phase = "replaying";
        for (;;) {
            if (cancelled && !old) return;
            if (journal.empty()) {
                candidate = std::move(target);
                if (barrier->ready(cursor.next)) stats.phase = "matched";
                cv.wait(lock, [&] { return cancelled || trial || !journal.empty(); });
                if (trial && !cancelled) {
                    auto frame = std::move(*trial);
                    trial.reset();
                    target = std::move(candidate);
                    lock.unlock();
                    auto output = target->step(cursor, frame);
                    lock.lock();
                    if (cancelled) return;
                    if (deferred) {
                        // The source already published this frame. The result
                        // is now replay evidence only. Never execute it twice.
                        require(sha256(output.output) == *deferred, "late trial frame differs");
                        barrier->verified(cursor.next++);
                        ++stats.replayed;
                        deferred.reset();
                        continue;
                    }
                    candidate = std::move(target);
                    answer = std::move(output);
                    cv.notify_one();
                    cv.wait(lock, [&] { return cancelled || old; });
                }
                if (old) {
                    auto released = std::move(old);
                    auto last = old_pos;
                    lock.unlock();
                    released->release(last);
                    released.reset();
                    lock.lock();
                    stats.retired = true;
                    stats.phase = "committed";
                    return;
                }
                if (cancelled) return;
                target = std::move(candidate);
            }
            stats.phase = "replaying";
            Entry item = std::move(journal.front());
            journal.pop_front();
            buffered -= item.input.size();
            lock.unlock();
            require(item.seq == cursor.next, "replay sequence hole");
            auto result = target->step(cursor, item.input);
            require(sha256(result.output) == item.expected,
                    "shadow output differs at frame " + std::to_string(item.seq));
            ++cursor.next;
            lock.lock();
            if (cancelled) return;
            barrier->verified(item.seq);
            ++stats.replayed;
        }
    }
};

Call::Call(Lease worker, std::string id, uint64_t seed, View initialization)
    : pos_{std::move(id)}, active_(std::move(worker)) {
    require(initialization.size() <= max_init, "initial state too large");
    active_->start(pos_, seed, initialization);
}
Call::~Call() {
    try {
        close();
    } catch (...) {
    }
}
void Call::close() {
    auto live = std::move(active_);
    if (live) live->release(pos_);
    flight_.reset();
}

void Call::begin(const std::string& destination, Connector connector) {
    require(!flight_ && active_, "migration already running or call closed");
    flight_ = std::make_unique<Flight>(destination, device(), std::move(connector));
}

void Call::after_publish() {
    if (!flight_) return;
    auto& f = *flight_;
    std::unique_lock lock(f.mu);
    if (!f.prepared || f.cancelled || f.barrier) return;
    f.stats.phase = "capturing";
    lock.unlock();
    auto start = Clock::now();
    try {
        auto ticket = active_->freeze(pos_);
        require(ticket.at == pos_ && ticket.size <= max_state, "snapshot cursor or length mismatch");
        lock.lock();
        f.stats.capture_ms = ms_since(start);
        f.stats.phase = "copying";
        f.stats.at = pos_.next;
        f.stats.bytes = ticket.size;
        f.barrier.emplace(pos_.next);
        f.snapshot.emplace(std::move(ticket));
        f.cv.notify_one();
    } catch (const std::exception& e) {
        if (!lock.owns_lock()) lock.lock();
        f.fail(e.what());
    }
}

Step Call::step(uint64_t seq, View input, const std::function<bool()>& permit) {
    require(active_ && seq == pos_.next && input.size() <= max_step, "unexpected caller frame");
    bool probing = false;
    if (flight_) {
        auto& f = *flight_;
        std::lock_guard lock(f.mu);
        if (!f.cancelled && !f.stats.cut && f.candidate && f.barrier && f.barrier->ready(seq)) {
            // Race both leases on the first unpublished input. A slow or dead
            // destination cannot make us wait its RPC timeout on the audio path.
            f.trial.emplace(input.begin(), input.end());
            probing = true;
            f.cv.notify_one();
        }
    }
    auto output = active_->step(pos_, input);
    ++pos_.next;
    if (flight_) {
        auto& f = *flight_;
        std::unique_lock lock(f.mu);
        if (probing) {
            auto t = Clock::now();
            bool on_time =
                f.cv.wait_for(lock, std::chrono::milliseconds(15), [&] { return f.cancelled || f.answer; });
            f.stats.trial_wait_ms = std::max(f.stats.trial_wait_ms, ms_since(t));
            if (f.cancelled) return output;
            if (!on_time) {
                // Another call may temporarily occupy the destination. The
                // live source still owns the sequence, so publish its answer
                // and fold the in-flight trial into the verified tail.
                if (++f.stats.trial_misses >= max_trial_misses) {
                    f.fail("trial frame late");
                } else {
                    f.deferred = sha256(output.output);
                    f.barrier->published(seq);
                    f.stats.phase = "replaying";
                }
            } else if (f.answer->output != output.output)
                f.fail("trial frame differs");
            else if (!permit())
                f.fail("destination was drained before commit");
            else {
                f.old_pos = pos_;
                f.old = std::move(active_);
                active_ = std::move(f.candidate);
                ++pos_.epoch;
                f.stats.cut = seq;
                f.stats.total_ms = ms_since(f.requested);
                f.stats.phase = "retiring";
                f.cv.notify_one();
                return std::move(*f.answer);
            }
            return output;
        }
        if (f.barrier && !f.stats.cut && !f.cancelled) {
            if (f.barrier->source - f.barrier->target >= max_tail ||
                f.buffered + input.size() > max_journal_bytes) {
                f.fail("replay backlog exceeded budget");
            } else {
                f.journal.push_back({seq, Bytes(input.begin(), input.end()), sha256(output.output)});
                f.buffered += input.size();
                f.barrier->published(seq);
                f.cv.notify_one();
            }
        }
    }
    return output;
}

bool Call::finished() const {
    if (!flight_) return false;
    std::lock_guard lock(flight_->mu);
    return flight_->complete;
}
MoveStats Call::stats() const {
    if (!flight_) return {};
    std::lock_guard lock(flight_->mu);
    return flight_->stats;
}
MoveStats Call::reap() {
    require(finished(), "migration is still running");
    auto result = stats();
    flight_.reset();
    return result;
}
} // namespace df
