#include "defrag/model.hpp"
#include "defrag/net.hpp"
#include <algorithm>
#include <boost/json.hpp>
#include <iostream>
#include <thread>

namespace {
using namespace df;
namespace j = boost::json;
struct Client {
    Link link;
    std::unique_ptr<Job> reference;
    Bytes input;
    uint64_t seq = 0, epoch = 0;
    bool retired = false;

    Client(const std::string& origin, unsigned seed, std::string_view node)
        : link(dial(origin, "/v1/call?seed=" + std::to_string(seed))), reference(make_echo()->start(seed)),
          input(frame_bytes, seed) {
        auto greeting = j::parse(string_of(link->receive()));
        require(greeting.at("node").as_string() == node, "incorrect initial packing");
    }
    void step(bool drain = false) {
        input[(seq * 31) % frame_bytes] ^= uint8_t(seq);
        Writer w;
        w.u64(seq);
        w.u8(drain ? 1 : 0);
        w.raw(input);
        link->send(w.take());
        auto packet = link->receive();
        Reader r(packet);
        auto meta = j::parse(r.str());
        auto baseline = reference->step(input);
        auto out = Voice::decode(baseline);
        require(std::ranges::equal(out.pcm, r.raw(frame_bytes)), "another job's output or lost state");
        r.finish();
        require(meta.at("seq").to_number<uint64_t>() == seq++, "stream sequence");
        auto e = meta.at("epoch").to_number<uint64_t>();
        require(e >= epoch && e <= 1, "unexpected promotion");
        if (e == 1) require(meta.at("node") == "b", "unexpected destination");
        epoch = e;
        retired = meta.at("move").at("retired").as_bool();
    }
    void close() {
        Writer w;
        w.u64(seq);
        w.u8(3);
        link->send(w.take());
        require(j::parse(string_of(link->receive())).at("event") == "ended", "missing hangup");
        link.reset();
    }
};
} // namespace
int main(int argc, char** argv) try {
    using namespace df;
    set_signal_handlers();
    require(argc == 2, "missing origin");
    std::string origin = argv[1];
    Client x(origin, 9, "a"), y(origin, 17, "a"), blocker(origin, 54, "b");
    x.step(true);
    y.step();
    auto blocked = dial(origin, "/v1/call");
    require(j::parse(string_of(blocked->receive())).at("event") == "error", "reserved slot reused");
    for (int i = 0; i < 300 && !x.retired; ++i) {
        x.step();
        y.step();
        blocker.step();
        require(y.epoch == 0 && blocker.epoch == 0, "moved despite lack of capacity");
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    require(x.epoch == 1 && x.retired, "first job not retired");
    // A is still cordoned even after one slot becomes free.
    blocked = dial(origin, "/v1/call");
    require(j::parse(string_of(blocked->receive())).at("event") == "error", "admitted to draining GPU");
    blocker.close();
    for (int i = 0; i < 300 && !y.retired; ++i) {
        x.step();
        y.step();
        std::this_thread::sleep_for(std::chrono::milliseconds(2));
    }
    require(y.epoch == 1 && y.retired, "waiting job did not move when capacity freed");
    x.step();
    y.step();
    x.close();
    y.close();
    std::cout << "Three simultaneous calls, one spare slot, two safe moves under a single drain request\n";
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
