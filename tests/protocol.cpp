#include "defrag/call.hpp"
#include "defrag/fleet.hpp"
#include "defrag/net.hpp"

#include <atomic>
#include <chrono>
#include <iostream>
#include <thread>

using namespace df;
using namespace std::chrono_literals;

namespace {
template <class Action> void rejects(Action action) {
    bool rejected = false;
    try {
        action();
    } catch (const std::exception&) {
        rejected = true;
    }
    require(rejected, "expected operation to be rejected");
}
// Explore every order of publication and successful replay for a finite tail.
// The two independent counters here come from the schedule, not the class.
size_t schedules(Barrier b, uint64_t at, unsigned sent, unsigned matched) {
    require(b.source == at + sent && b.target == at + matched && b.snapshot == at,
            "frontier disagrees with schedule");
    require(!b.ready(at + sent + 1), "future promotion");
    require(b.ready(at + sent) == (sent == matched && sent != 0), "wrong trial eligibility");
    if (matched == 10) return 1;
    size_t sum = 0;
    if (sent < 10) {
        auto next = b;
        next.published(at + sent);
        sum += schedules(next, at, sent + 1, matched);
    }
    if (matched < sent) {
        b.verified(at + matched);
        sum += schedules(b, at, sent, matched + 1);
    }
    return sum;
}
void test_barrier() {
    require(schedules(Barrier(137), 137, 0, 0) == 16796, "missing legal replay schedule");
    Barrier end(UINT64_MAX - 1);
    end.published(UINT64_MAX - 1);
    end.verified(UINT64_MAX - 1);
    rejects([&] { end.published(UINT64_MAX); });
    rejects([&] { end.verified(UINT64_MAX); });
    require(!end.ready(0), "wrapped promotion");
    for (unsigned at = 0; at < 12; ++at) {
        Barrier b(at);
        require(!b.ready(at), "must verify a nonempty tail");
        rejects([&] { b.published(at + 1); });
        rejects([&] { b.verified(at); });
        for (unsigned n = 0; n < 15; ++n)
            b.published(at + n);
        for (unsigned n = 0; n < 15; ++n) {
            require(!b.ready(at + 15), "early handoff");
            b.verified(at + n);
            rejects([&] { b.verified(at + n); });
        }
        require(b.ready(at + 15) && !b.ready(at + 14), "bad handoff boundary");
        b.published(at + 15);
        require(!b.ready(at + 15), "new publication invalidates ready");
    }
}
void test_wire() {
    Writer w;
    w.u64(0xffffffffffffffffull);
    w.str("yo");
    w.u8(19);
    auto bytes = w.take();
    for (size_t n = 0; n < bytes.size(); ++n) {
        rejects([&] {
            Reader r(View(bytes).first(n));
            r.u64();
            r.str();
            r.u8();
        });
    }
    Reader r(bytes);
    require(r.u64() == UINT64_MAX, "wire endianness");
    rejects([&] { r.str(1); });
    rejects([&] { r.finish(); });
    auto model = make_echo();
    auto x = model->start(18);
    auto s = x->save().copy();
    rejects([&] { model->restore(s, 1); });
    s.pop_back();
    rejects([&] { model->restore(s, 0); });
}
void test_fleet() {
    Fleet f({{"a", "url1", 2}, {"b", "url2", 2}});
    require(f.admit("a1").name == "a" && f.admit("a2").name == "a", "pack");
    require(f.cordon("a", true), "missing node");
    require(f.admit("b1").name == "b", "admitted to draining node");
    require(f.reserve("a1")->name == "b" && !f.reserve("a2"), "overbooked");
    f.cordon("b", true);
    require(!f.promote("a1"), "promoted after destination cordon");
    f.settled("a1", false);
    rejects([&] { f.admit("b2"); });
    f.cordon("b", false);
    require(f.reserve("a2")->name == "b" && f.promote("a2"), "no migration");
    f.cordon("a", false);
    rejects([&] { f.admit("replacement"); });
    f.settled("a2", true);
    require(f.admit("replacement").name == "a", "retired slot leaked");
    rejects([&] { f.progress({"a2", 0, 100}, "live"); });
    f.progress({"a2", 1, 99}, "live");
    f.erase("a2");

    Fleet pair({{"a", "url1", 2}, {"b", "url2", 2}});
    pair.admit("alice");
    pair.admit("bob");
    pair.cordon("a", true);
    require(pair.reserve("alice") && !pair.reserve("bob"), "two replays on one GPU");
    require(pair.promote("alice") && !pair.reserve("bob"), "overlap during retirement");
    pair.settled("alice", true);
    require(pair.reserve("bob").has_value(), "second drain did not make progress");
}
enum class Fault {
    ok,
    cold,
    model,
    same_gpu,
    broken_transfer,
    diverge,
    trial,
    late,
    late_once,
    late_diverge,
    wrong_trial,
    veto,
    release,
    backlog
};
struct Monitor {
    Fault fault;
    std::atomic_bool install_done{false};
    std::atomic_int releases{0};
    std::atomic_int source_steps{0}, shadow_steps{0};
    std::atomic_bool attempt_trial{false};
    std::atomic_bool delayed{false};
};
class Local final : public Worker {
    Monitor& m_;
    bool shadow_;
    Position pos_;
    std::unique_ptr<Model> model_ = make_echo();
    std::unique_ptr<Job> job_;

  public:
    Local(Monitor& m, bool dst) : m_(m), shadow_(dst) {}
    Device device() const override {
        return {shadow_ && m_.fault == Fault::model ? "other" : "test", "test",
                shadow_ && m_.fault != Fault::same_gpu ? "b" : "a"};
    }
    void start(const Position& p, uint64_t seed, View initialization) override {
        pos_ = p;
        job_ = model_->start(seed, initialization);
    }
    Ticket freeze(const Position& p) override {
        require(p == pos_, "bad freeze cursor");
        auto bytes = job_->save().copy();
        return {p, bytes.size(), [data = std::move(bytes), p](Worker& worker) {
                    auto& dest = dynamic_cast<Local&>(worker);
                    if (dest.m_.fault == Fault::backlog) {
                        // Hold the transfer until a full overflow, independent of machine
                        // speed and sanitizer overhead.
                        auto deadline = Clock::now() + 3s;
                        while (dest.m_.source_steps.load() < int(p.next) + 226 && Clock::now() < deadline)
                            std::this_thread::sleep_for(1ms);
                    } else
                        std::this_thread::sleep_for(6ms);
                    if (dest.m_.fault == Fault::broken_transfer) throw std::runtime_error("checksum");
                    dest.job_ = dest.model_->restore(data, p.next);
                    dest.pos_ = p;
                    ++dest.pos_.epoch;
                    dest.m_.install_done = true;
                    return Transfer{data.size(), hex(sha256(data)), 6, 0};
                }};
    }
    Step step(const Position& p, View input) override {
        require(job_ && p == pos_, "job cursor diverged");
        bool first_late = false;
        if (shadow_) {
            ++m_.shadow_steps;
            if (m_.fault == Fault::late && m_.attempt_trial) std::this_thread::sleep_for(150ms);
            if ((m_.fault == Fault::late_once || m_.fault == Fault::late_diverge) && m_.attempt_trial &&
                !m_.delayed.exchange(true)) {
                first_late = true;
                std::this_thread::sleep_for(65ms);
            }
            if (m_.fault == Fault::trial && m_.attempt_trial) throw std::runtime_error("lost destination");
        } else
            ++m_.source_steps;
        auto out = job_->step(input);
        if (first_late && m_.fault == Fault::late_diverge) out.back() ^= 1;
        if (shadow_ && (m_.fault == Fault::diverge || (m_.fault == Fault::wrong_trial && m_.attempt_trial)))
            out.back() ^= 1;
        ++pos_.next;
        return {std::move(out), 0};
    }
    void release(const Position& p) override {
        require(p == pos_, "release mismatch");
        job_.reset();
        ++m_.releases;
        if (!shadow_ && m_.fault == Fault::release) throw std::runtime_error("no ACK");
    }
};

void test_cancel() {
    Monitor monitor{Fault::ok};
    Call c(std::make_unique<Local>(monitor, false), "cancel", 19);
    std::atomic_bool interrupted{false};
    c.begin("b", [&](auto&, std::stop_token cancel) -> Lease {
        auto end = Clock::now() + 2s;
        while (!cancel.stop_requested() && Clock::now() < end)
            std::this_thread::yield();
        interrupted = cancel.stop_requested();
        throw std::runtime_error("cancelled dial");
    });
    auto start = Clock::now();
    c.close();
    require(interrupted && ms_since(start) < 1500 && monitor.releases == 1,
            "hangup blocked on a cold target");
}

void run_case(Fault mode) {
    Monitor m{mode};
    auto baseline = make_echo()->start(17);
    Call c(std::make_unique<Local>(m, false), "demo", 17);
    Bytes input(frame_bytes, 0);
    rejects([&] { c.step(1, input); });
    c.begin("b", [&](auto&, std::stop_token) -> Lease {
        std::this_thread::sleep_for(1ms);
        if (mode == Fault::cold) throw std::runtime_error("cold start failed");
        return std::make_unique<Local>(m, true);
    });
    rejects([&] { c.begin("b"); });
    bool permit = false;
    auto start = Clock::now();
    uint64_t seq = 0;
    while (!c.finished()) {
        require(ms_since(start) < 3000, "handoff did not finish");
        input[seq % frame_bytes] ^= 123;
        const auto report = c.stats();
        if ((mode == Fault::trial || mode == Fault::late || mode == Fault::late_once ||
             mode == Fault::late_diverge || mode == Fault::wrong_trial) &&
            !m.attempt_trial && report.at && seq > report.at) {
            while (!c.finished() && c.stats().phase != "matched" && ms_since(start) < 2500)
                std::this_thread::yield();
            m.attempt_trial = true;
        }
        auto step_start = Clock::now();
        auto out = c.step(seq, input, [&] {
            permit = true;
            return mode != Fault::veto;
        });
        if (mode == Fault::late) require(ms_since(step_start) < 120, "waited for stalled target");
        require(out.output == baseline->step(input), "audible discontinuity");
        c.after_publish();
        ++seq;
        if (mode != Fault::backlog || !c.stats().at) std::this_thread::sleep_for(1ms);
    }
    auto stats = c.reap();
    bool success = mode == Fault::ok || mode == Fault::release || mode == Fault::late_once;
    if (mode == Fault::late_once || mode == Fault::late_diverge) {
        require(stats.trial_misses == 1 && m.delayed, "slow frame was not deferred");
        if (mode == Fault::late_diverge)
            require(stats.error == "late trial frame differs", "missed corrupt late result");
    }
    require(c.position().epoch == uint64_t(success),
            "wrong owner in case " + std::to_string(int(mode)) + " (" + stats.phase + ")");
    require(stats.phase == (success ? "committed" : "aborted"), "terminal phase");
    require((stats.cut > 0) == success, "cut on abort");
    if (success) {
        require(stats.at + stats.replayed == stats.cut && stats.replayed > 0, "unverified cut");
        require(permit && m.releases == 1, "no release");
        require(stats.retired == (mode != Fault::release), "false release ACK");
        require(m.source_steps == int(stats.cut + 1), "source used after cutover");
    } else
        require(m.source_steps == int(seq), "source skipped frame after failed move");
    require(c.step(seq, input).output == baseline->step(input), "continuation");
    c.close();
}
} // namespace
int main() try {
    test_barrier();
    test_wire();
    test_fleet();
    test_cancel();
    for (auto mode : {Fault::ok, Fault::cold, Fault::model, Fault::same_gpu, Fault::broken_transfer,
                      Fault::diverge, Fault::trial, Fault::late, Fault::late_once, Fault::late_diverge,
                      Fault::wrong_trial, Fault::veto, Fault::release, Fault::backlog})
        run_case(mode);
    std::cout << "Protocol, capacity, rollback and continuity checks passed\n";
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
