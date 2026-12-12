#include "defrag/model.hpp"
#include "defrag/net.hpp"
#include <algorithm>
#include <boost/json.hpp>
#include <iostream>
#include <thread>
namespace j = boost::json;
int main(int argc, char** argv) try {
    using namespace df;
    set_signal_handlers();
    require(argc == 2, "missing router URL");
    auto client = dial(argv[1], "/v1/call?seed=7");
    auto greeting = j::parse(string_of(client->receive())).as_object();
    require(greeting.at("node") == "a", "bad greeting");
    auto model = make_echo();
    auto baseline = model->start(7);
    Bytes frame(frame_bytes, 1);
    unsigned epoch = 0;
    bool drained = false, retired = false;
    for (int i = 0; i < 200; ++i) {
        frame[i] = 2 + i;
        Writer w;
        w.u64(i);
        w.u8(i == 2 || (i == 40 && epoch == 1) ? 2 : i == 80 ? 1 : 0);
        w.raw(frame);
        client->send(w.take());
        auto response = client->receive();
        Reader r(response);
        auto meta = j::parse(r.str()).as_object();
        auto audio = r.raw(frame_bytes);
        r.finish();
        auto ref = baseline->step(frame);
        auto expected = Voice::decode(ref);
        require(std::ranges::equal(audio, expected.pcm), "PCM differs from uninterrupted call");
        require(meta.at("seq").to_number<int>() == i, "wrong frame");
        auto e = meta.at("epoch").to_number<unsigned>();
        require(e == epoch || e == epoch + 1, "wrong epoch");
        require(meta.at("node") == (e % 2 == 0 ? "a" : "b"), "bad placement");
        epoch = e;
        auto& m = meta.at("move").as_object();
        if (i >= 80 && epoch == 3) {
            drained = true;
            retired = m.at("retired").as_bool();
        }
        if (retired) {
            Writer end;
            end.u64(i + 1);
            end.u8(3);
            client->send(end.take());
            require(j::parse(string_of(client->receive())).at("event") == "ended", "hangup");
            break;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(4));
    }
    require(drained && retired, "did not complete all moves");
    std::cout << "Two moves and a drain, exact match with uninterrupted echo on every frame\n";
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
