#include "defrag/net.hpp"
#include "defrag/worker.hpp"
#include <iostream>
#include <thread>

namespace {
using namespace df;
template <class F> void expect_error(std::string_view expected, F request) {
    try {
        request();
    } catch (const std::exception& e) {
        require(std::string_view(e.what()).find(expected) != std::string_view::npos, e.what());
        return;
    }
    throw std::runtime_error("expected operation to fail: " + std::string(expected));
}
// Exercise the actual wire checksum at the receiver with valid lengths,
// a real model ID and an intentionally changed byte.
void corrupt_block(const std::string& origin, const std::string& model) {
    auto link = dial(origin, "/internal/job");
    link->receive();
    Writer install;
    install.u32(0x32464447);
    install.u8(6); // install
    install.str(random_id());
    install.u64(0);
    install.u64(5);
    install.str(model);
    Bytes data(chunk_size + 183, 91);
    install.u64(data.size());
    install.raw(sha256(data));
    link->send(install.take());
    link->send(View(data).first(chunk_size));
    data.back() ^= 1;
    link->send(View(data).subspan(chunk_size));
    auto response = link->receive();
    Reader r(response);
    require(r.u32() == 0x32464447 && r.u8() == 9 && r.str() == "corrupt checkpoint",
            "accepted corrupt bytes");
    r.finish();
}
} // namespace
int main(int argc, char** argv) try {
    using namespace df;
    require(argc == 3, "worker-check originA originB");
    set_signal_handlers();
    {
        std::stop_source cancel;
        auto stale = dial(argv[1], "/internal/job", 180, cancel.get_token());
        stale->receive(); // the greeting is the final unsolicited message
        auto start = Clock::now();
        std::jthread closer([&] {
            std::this_thread::sleep_for(std::chrono::milliseconds(15));
            cancel.request_stop();
        });
        bool interrupted = false;
        try {
            stale->receive(4);
        } catch (const std::exception&) {
            interrupted = true;
        }
        require(interrupted && cancel.stop_requested() && ms_since(start) < 2000,
                "failed to interrupt an idle socket");
    }
    auto a = connect_worker(argv[1]);
    std::cout << "source " << a->device().kind << " " << a->device().id << std::endl;
    auto b = connect_worker(argv[2]);
    std::cout << "target " << b->device().kind << " " << b->device().id << std::endl;
    require(a->device().id != b->device().id, "same device");
    corrupt_block(argv[2], b->device().model);
    Position pos{random_id()};
    a->start(pos, 19);
    Bytes input(frame_bytes, 6);
    for (int i = 0; i < 6; ++i) {
        a->step(pos, input);
        ++pos.next;
    }
    auto dest = pos;
    ++dest.epoch;
    auto t = Clock::now();
    auto checkpoint = a->freeze(pos);
    double freeze = ms_since(t);
    auto transfer = checkpoint.copy(*b);
    expect_error("checkpoint unavailable", [&] {
        auto second = connect_worker(argv[2]);
        checkpoint.copy(*second);
    });
    std::cout << transfer.bytes << " bytes " << transfer.digest << " freeze_ms=" << freeze
              << " transfer_ms=" << transfer.pull_ms << " install_ms=" << transfer.push_ms << std::endl;
    for (int i = 0; i < 20; ++i) {
        input[i * 300] = 180 + i;
        auto expected = a->step(pos, input);
        auto actual = b->step(dest, input);
        require(expected.output == actual.output, "resumed output mismatch");
        ++pos.next;
        ++dest.next;
    }
    a->release(pos);
    auto last = b->step(dest, input);
    ++dest.next;
    b->release(dest);
    auto fresh = connect_worker(argv[1]);
    Position unrelated{random_id()};
    fresh->start(unrelated, 77);
    ++unrelated.epoch;
    expect_error("stale lease", [&] { fresh->step(unrelated, input); });
    fresh.reset();
    std::cout << "20 identical continuation steps and one on destination alone (" << last.compute_ms << " ms)"
              << std::endl;
    return 0;
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
