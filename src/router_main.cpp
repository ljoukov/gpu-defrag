#include "defrag/fleet.hpp"
#include "defrag/media.hpp"
#include "defrag/net.hpp"

#include <boost/json.hpp>
#include <charconv>
#include <iostream>
#include <sstream>

namespace {
using namespace df;
namespace j = boost::json;
j::object describe(const MoveStats& m) {
    return {{"phase", m.phase},
            {"error", m.error},
            {"from", m.source},
            {"to", m.target},
            {"snapshot", m.at},
            {"replayed", m.replayed},
            {"cut", m.cut},
            {"bytes", m.bytes},
            {"prepare_ms", m.prepare_ms},
            {"capture_ms", m.capture_ms},
            {"relay_ms", m.copy_ms},
            {"trial_wait_ms", m.trial_wait_ms},
            {"trial_misses", m.trial_misses},
            {"restore_ms", m.restore_ms},
            {"total_ms", m.total_ms},
            {"sha256", m.hash},
            {"retired", m.retired}};
}
std::vector<Node> nodes() {
    std::vector<Node> result;
    auto config = env("DF_WORKERS", "a=http://127.0.0.1:8101,b=http://127.0.0.1:8102");
    auto slots = std::stoul(env("DF_SLOTS", "1"));
    std::istringstream list(config);
    for (std::string item; std::getline(list, item, ',');) {
        auto i = item.find('=');
        require(i != std::string::npos, "DF_WORKERS expects name=URL pairs");
        result.push_back({item.substr(0, i), item.substr(i + 1), static_cast<unsigned>(slots)});
    }
    return result;
}
struct Admission {
    Fleet& fleet;
    std::string id;
    ~Admission() { fleet.erase(id); }
};
uint64_t seed_for(std::string_view path) {
    if (path == "/v1/call") return Reader(bytes_of(random_id())).u64();
    constexpr std::string_view prefix = "/v1/call?seed=";
    require(path.starts_with(prefix), "expected /v1/call");
    auto s = path.substr(prefix.size());
    uint64_t seed = 0;
    auto [last, ec] = std::from_chars(s.data(), s.data() + s.size(), seed);
    require(ec == std::errc() && last == s.data() + s.size(), "invalid seed");
    return seed;
}
void handle_call(Fleet& fleet, std::string_view path, Channel& client) {
    constexpr std::string_view suffix = "&codec=opus";
    const bool compressed = path.ends_with(suffix);
    if (compressed) path.remove_suffix(suffix.size());
    constexpr std::string_view voice = "&voice=1";
    const bool reference = path.ends_with(voice);
    if (reference) path.remove_suffix(voice.size());
    auto seed = seed_for(path);
    Bytes initialization;
    if (reference) {
        initialization = client.receive(15);
        require(!initialization.empty() && initialization.size() <= max_init, "bad speaker reference");
    }
    Media codec(compressed);
    auto id = random_id();
    auto current = fleet.admit(id);
    Admission guard{fleet, id};
    auto start = Clock::now();
    Call call(connect_worker(current.origin), id, seed, initialization);
    // Only the first lease needs the profile. The checkpoint includes the
    // recurrent state and prompt KV rows that now represent this speaker.
    Bytes().swap(initialization);
    const auto device = call.device();
    fleet.progress(call.position(), "live");
    client.text(j::serialize(j::object{{"event", "ready"},
                                       {"id", id},
                                       {"node", current.name},
                                       {"model", device.model},
                                       {"device", device.kind},
                                       {"uuid", device.id},
                                       {"setup_ms", ms_since(start)},
                                       {"sample_rate", sample_rate},
                                       {"samples", frame_samples},
                                       {"reference", reference},
                                       {"codec", compressed ? "opus" : "pcm"},
                                       {"seed", std::to_string(seed)}}));

    Time first_input;
    MoveStats last;
    std::optional<Node> target;
    while (true) {
        auto frame = client.receive(20);
        Reader r(frame);
        auto seq = r.u64();
        auto flags = r.u8();
        require(seq == call.position().next, "duplicate or skipped input");
        if (flags == 3) {
            r.finish();
            call.close();
            client.text("{\"event\":\"ended\"}");
            break;
        }
        if (seq == 0) first_input = Clock::now();
        const auto ingress = ms_since(first_input);
        auto pcm = codec.decode(r.raw(frame.size() - 9));
        r.finish();
        require(flags <= 2, "invalid control flag");
        if (call.finished()) {
            last = call.reap();
            fleet.settled(id, last.cut != 0);
            target.reset();
            std::cerr << j::serialize(j::object{{"event", "move"}, {"id", id}, {"stats", describe(last)}})
                      << std::endl;
        }
        if (flags) fleet.request(id, flags == 1);
        if (!call.moving()) {
            target = fleet.reserve(id);
            if (target) call.begin(target->origin);
        }
        auto t = Clock::now();
        auto result = call.step(seq, pcm, [&] {
            if (!fleet.promote(id)) return false;
            current = *target;
            return true;
        });
        auto worker_ms = ms_since(t);
        auto out = Voice::decode(result.output);
        auto stats = call.moving() ? call.stats() : last;
        fleet.progress(call.position(), call.moving() ? stats.phase : "live");
        auto fields = j::object{{"seq", seq},
                                {"ingress_ms", ingress},
                                {"node", current.name},
                                {"uuid", call.device().id},
                                {"epoch", call.position().epoch},
                                {"token", out.token},
                                {"text", out.text},
                                {"compute_ms", result.compute_ms},
                                {"worker_ms", worker_ms},
                                {"move", describe(stats)}};
        if (compressed) fields["raw_sha256"] = hex(sha256(out.pcm));
        auto audio = codec.encode(out.pcm);
        fields["egress_ms"] = ms_since(first_input);
        const auto meta = j::serialize(fields);
        Writer w(meta.size() + audio.size() + 4);
        w.str(meta);
        w.raw(audio);
        client.send(w.take());
        call.after_publish();
    }
}
Response admin(Fleet& fleet, std::string_view method, std::string_view path) {
    if (method == "GET" && path == "/internal/ready")
        return {200, j::serialize(j::object{{"ok", true}, {"opus", Media::available()}})};
    if (method == "GET" && path == "/v1/fleet") {
        auto state = j::parse(fleet.json());
        state.as_object()["opus"] = Media::available();
        state.as_object()["reference"] = true;
        return {200, j::serialize(state)};
    }
    constexpr std::string_view prefix = "/v1/workers/";
    if (method == "POST" && path.starts_with(prefix)) {
        auto suffix = path.substr(prefix.size());
        auto split = suffix.find('/');
        if (split != std::string_view::npos) {
            auto op = suffix.substr(split + 1);
            auto node = suffix.substr(0, split);
            if ((op == "drain" || op == "uncordon") && fleet.cordon(node, op == "drain"))
                return {200, fleet.json()};
        }
    }
    return {404, "{\"error\":\"unknown endpoint\"}"};
}
} // namespace

int main() try {
    Fleet fleet(nodes());
    serve(
        std::stoi(env("PORT", "8100")), [&](auto method, auto path) { return admin(fleet, method, path); },
        [&](std::string_view path, Channel& client) {
            try {
                handle_call(fleet, path, client);
            } catch (const std::exception& e) {
                auto error = j::serialize(j::object{{"event", "error"}, {"error", e.what()}});
                std::cerr << error << std::endl;
                client.text(error);
            }
        });
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
