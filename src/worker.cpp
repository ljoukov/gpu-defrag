#include "defrag/worker.hpp"
#include "defrag/net.hpp"
#include <algorithm>
#include <iostream>
#include <map>
#include <mutex>
#include <thread>

namespace df {
namespace {
enum Op : uint8_t { hello = 1, start_job, infer, snapshot, claim, install, release_job, success, failure };
void write_pos(Writer& w, const Position& pos) {
    w.str(pos.job);
    w.u64(pos.epoch);
    w.u64(pos.next);
}
Position read_pos(Reader& r) {
    return {r.str(64), r.u64(), r.u64()};
}
Writer packet(Op op) {
    Writer w;
    w.u32(0x32464447); // GDF2
    w.u8(op);
    return w;
}
Op opcode(Reader& r) {
    require(r.u32() == 0x32464447, "incompatible worker protocol");
    auto op = static_cast<Op>(r.u8());
    if (op == failure) throw std::runtime_error("worker: " + r.str());
    return op;
}
void checked(Reader& r, Op expected, const Position& pos) {
    require(opcode(r) == expected, "unexpected worker reply");
    require(read_pos(r) == pos, "worker position mismatch");
}
Writer at(Op op, const Position& pos) {
    auto w = packet(op);
    write_pos(w, pos);
    return w;
}
void ack(Channel& channel, const Position& pos) {
    auto data = channel.receive(40);
    Reader r(data);
    checked(r, success, pos);
    r.finish();
}

constexpr std::string_view worker_path = "/internal/job";
constexpr std::string_view state_path = "/internal/checkpoint";

class Remote final : public Worker {
    std::string origin_;
    std::stop_token cancel_;
    Link link_;
    Device device_;
    Transfer transfer(const std::string& source, const Position& at_source, const std::string& key,
                      size_t length, const std::string& model) {
        require(model == device_.model && length > 0 && length <= max_state, "incompatible destination");
        auto t = Clock::now();
        auto pull = dial(source, std::string(state_path), 10, cancel_);
        auto request = at(claim, at_source);
        request.str(key);
        pull->send(request.take());
        auto meta = pull->receive();
        Reader r(meta);
        checked(r, success, at_source);
        require(r.u64() == length, "source checkpoint length");
        auto digest = r.digest();
        r.finish();

        // A bounded streaming relay. Backpressure applies only to the transfer
        // channels, never to the primary inference connection.
        auto restore = at(install, at_source);
        restore.str(model);
        restore.u64(length);
        restore.raw(digest);
        link_->send(restore.take());
        size_t remaining = length;
        try {
            while (remaining) {
                auto block = pull->receive();
                require(block.size() == std::min(remaining, chunk_size), "short checkpoint block");
                link_->send(block);
                remaining -= block.size();
            }
            // The source must keep its stream open until the relay has received
            // the final bytes, even if its own write() calls already completed.
            pull->send(at(success, at_source).take());
        } catch (const std::exception& e) {
            throw std::runtime_error("relay with " + std::to_string(remaining) + " bytes left: " + e.what());
        }
        auto sent = Clock::now();
        auto dest = at_source;
        ++dest.epoch;
        ack(*link_, dest);
        return {length, hex(digest), std::chrono::duration<double, std::milli>(sent - t).count(),
                ms_since(sent)};
    }

  public:
    Remote(std::string url, std::stop_token cancel)
        : origin_(std::move(url)), cancel_(cancel),
          link_(dial(origin_, std::string(worker_path), 180, cancel)) {
        auto data = link_->receive(60);
        Reader r(data);
        require(opcode(r) == hello, "worker greeting");
        device_ = {r.str(), r.str(), r.str()};
        r.finish();
    }
    Device device() const override { return device_; }
    void start(const Position& pos, uint64_t seed, View initialization) override {
        auto w = at(start_job, pos);
        w.u64(seed);
        if (!initialization.empty()) w.blob(initialization);
        link_->send(w.take());
        ack(*link_, pos);
    }
    Step step(const Position& pos, View input) override {
        auto w = at(infer, pos);
        w.blob(input);
        link_->send(w.take());
        auto data = link_->receive(8);
        Reader r(data);
        checked(r, success, pos);
        double compute = r.u32() / 1000.0;
        auto output = r.blob(max_step);
        r.finish();
        return {{output.begin(), output.end()}, compute};
    }
    Ticket freeze(const Position& pos) override {
        link_->send(at(snapshot, pos).take());
        auto data = link_->receive(8);
        Reader r(data);
        checked(r, success, pos);
        auto key = r.str(64);
        auto n = r.u64();
        r.finish();
        return {pos, n, [source = origin_, pos, key, n, model = device_.model](Worker& dst) {
                    return dynamic_cast<Remote&>(dst).transfer(source, pos, key, n, model);
                }};
    }
    void release(const Position& pos) override {
        link_->send(at(release_job, pos).take());
        ack(*link_, pos);
        // The GPU has already confirmed the free. A missing final receipt
        // should not roll back that observation.
        try {
            link_->send(at(success, pos).take(), 2);
        } catch (const std::exception&) {
        }
    }
};

struct Frozen {
    Position pos;
    Snapshot state;
    Time created;
};

struct Host {
    Model& model;
    unsigned capacity, used = 0;
    std::mutex gpu, store, bandwidth;
    const size_t copy_mib = std::stoul(env("DF_COPY_MIB_S", "0"));
    Time next_block{};
    std::map<std::string, Frozen> staged;
    Host(Model& model, unsigned cap) : model(model), capacity(cap) {
        require(copy_mib <= 65536, "invalid DF_COPY_MIB_S");
    }

    // The relay both receives and re-sends every block. Bursts that exhaust
    // the network quota can stall unrelated small primary RPCs. Shape the
    // original sender, across all its downloads, with one block of burst.
    // A slow socket does not earn a burst allowance when it catches up.
    void pace(size_t bytes) {
        if (!copy_mib) return;
        std::lock_guard lock(bandwidth);
        std::this_thread::sleep_until(next_block);
        auto duration = std::chrono::duration<double>(double(bytes) / (copy_mib * 1048576.0));
        next_block = Clock::now() + std::chrono::duration_cast<Clock::duration>(duration);
    }

    void download(Channel& link) {
        auto data = link.receive();
        Reader r(data);
        require(opcode(r) == claim, "checkpoint claim required");
        auto pos = read_pos(r);
        auto key = r.str(64);
        r.finish();
        Frozen frozen;
        {
            std::lock_guard lock(store);
            auto it = staged.find(key);
            require(it != staged.end() && it->second.pos == pos && ms_since(it->second.created) < 30000,
                    "checkpoint unavailable on this instance");
            frozen = std::move(it->second);
            staged.erase(it);
        }
        auto w = at(success, pos);
        w.u64(frozen.state.bytes.size());
        w.raw(sha256(frozen.state.bytes));
        link.send(w.take());
        View bytes = frozen.state.bytes;
        while (!bytes.empty()) {
            auto block = bytes.first(std::min(chunk_size, bytes.size()));
            pace(block.size());
            link.send(block);
            bytes = bytes.subspan(block.size());
        }
        ack(link, pos);
    }
};

class Instance {
    Host& host_;
    Position cursor_;
    std::unique_ptr<Job> job_;
    std::string key_;
    void forget() {
        if (!key_.empty()) {
            std::lock_guard lock(host_.store);
            host_.staged.erase(key_);
            key_.clear();
        }
    }
    void stop() {
        forget();
        std::lock_guard lock(host_.gpu);
        if (job_) {
            job_.reset();
            --host_.used;
        }
    }
    void restore(Channel& link, Reader& r, Position source) {
        require(r.str() == host_.model.device().model, "model revision mismatch");
        size_t size = r.u64();
        require(size && size <= max_state, "checkpoint too large");
        auto digest = r.digest();
        r.finish();
        Bytes bytes;
        bytes.reserve(size);
        while (bytes.size() < size) {
            auto block = link.receive();
            require(block.size() == std::min(size - bytes.size(), chunk_size), "wrong checkpoint block size");
            bytes.insert(bytes.end(), block.begin(), block.end());
        }
        require(sha256(bytes) == digest, "corrupt checkpoint");
        std::lock_guard lock(host_.gpu);
        require(host_.used < host_.capacity, "no restore slot");
        job_ = host_.model.restore(bytes, source.next);
        ++host_.used;
        cursor_ = std::move(source);
        ++cursor_.epoch;
    }

  public:
    explicit Instance(Host& host) : host_(host) {}
    ~Instance() { stop(); }

    void run(Channel& link) {
        const auto dev = host_.model.device();
        auto hello_msg = packet(hello);
        hello_msg.str(dev.model);
        hello_msg.str(dev.kind);
        hello_msg.str(dev.id);
        link.send(hello_msg.take());
        for (;;) {
            auto message = link.receive(job_ ? 30 : 90);
            Reader r(message);
            auto op = opcode(r);
            auto pos = read_pos(r);
            require(!pos.job.empty() && pos.epoch != UINT64_MAX, "invalid worker cursor");
            if (!job_) {
                if (op == install)
                    restore(link, r, pos);
                else {
                    require(op == start_job && pos.next == 0 && pos.epoch == 0, "job must start at zero");
                    auto seed = r.u64();
                    auto initialization = r.empty() ? View{} : r.blob(max_init);
                    r.finish();
                    std::lock_guard lock(host_.gpu);
                    require(host_.used < host_.capacity, "no free slot");
                    job_ = host_.model.start(seed, initialization);
                    ++host_.used;
                    cursor_ = pos;
                }
                link.send(at(success, cursor_).take());
                continue;
            }
            require(pos == cursor_, "stale lease or input out of order");
            auto reply = at(success, pos);
            if (op == infer) {
                auto input = r.blob(max_step);
                r.finish();
                Bytes output;
                {
                    std::lock_guard lock(host_.gpu);
                    auto start = Clock::now();
                    output = job_->step(input);
                    reply.u32(static_cast<uint32_t>(ms_since(start) * 1000));
                }
                require(output.size() <= max_step, "output too large");
                reply.blob(output);
                ++cursor_.next;
            } else if (op == snapshot) {
                r.finish();
                forget();
                Snapshot state;
                try {
                    std::lock_guard lock(host_.gpu);
                    state = job_->save();
                    require(!state.bytes.empty() && state.bytes.size() <= max_state,
                            "invalid checkpoint length");
                } catch (const std::exception& e) {
                    // save() is read-only. A rejected snapshot leaves this lease live.
                    auto error = packet(failure);
                    error.str(e.what());
                    link.send(error.take());
                    continue;
                }
                key_ = random_id();
                reply.str(key_);
                reply.u64(state.bytes.size());
                std::lock_guard lock(host_.store);
                host_.staged.emplace(key_, Frozen{cursor_, std::move(state), Clock::now()});
            } else if (op == release_job) {
                r.finish();
                stop();
                link.send(reply.take());
                ack(link, pos);
                return;
            } else
                throw std::runtime_error("unexpected command");
            link.send(reply.take());
        }
    }
};
} // namespace

Lease connect_worker(const std::string& origin, std::stop_token cancel) {
    return std::make_unique<Remote>(origin, cancel);
}
void serve_worker(uint16_t port, Model& model, unsigned capacity) {
    Host host(model, capacity);
    serve(
        port,
        [&](std::string_view method, std::string_view path) -> Response {
            if (method != "GET" || path != "/internal/ready") return {404, "{}"};
            std::lock_guard lock(host.gpu);
            return {200, "{\"sessions\":" + std::to_string(host.used) + "}"};
        },
        [&](std::string_view path, Channel& link) {
            try {
                if (path == state_path)
                    host.download(link);
                else {
                    require(path == worker_path, "unknown worker endpoint");
                    Instance(host).run(link);
                }
            } catch (const std::exception& e) {
                auto w = packet(failure);
                w.str(e.what());
                link.send(w.take(), 2);
            }
        });
}
} // namespace df
