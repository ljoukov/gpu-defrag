#pragma once
#include "defrag/call.hpp"

#include <map>
#include <mutex>
#include <optional>

namespace df {
// One scheduling domain. State is bounded by slots, never by past call count.
// Slot reservations survive both the cold start and the old lease's release.
struct Node {
    std::string name, origin;
    unsigned slots = 1;
    bool draining = false;
};
struct Route {
    size_t active = 0;
    std::optional<size_t> staging, retiring;
    bool move = false;
    uint64_t epoch = 0, next = 0;
    std::string phase = "starting";
    Time retry_at{};
};
class Fleet {
    mutable std::mutex mutex_;
    std::vector<Node> nodes_;
    std::map<std::string, Route> routes_;
    unsigned used(size_t index) const;
    bool transferring(size_t index) const;
    std::optional<size_t> available(std::optional<size_t> exclude = {}) const;

  public:
    explicit Fleet(std::vector<Node> nodes);
    Node admit(const std::string& id);
    void erase(const std::string& id);
    void request(const std::string& id, bool drain);
    std::optional<Node> reserve(const std::string& id);
    bool promote(const std::string& id);
    void settled(const std::string& id, bool committed);
    void progress(const Position& pos, std::string phase);
    bool cordon(std::string_view node, bool drain);
    std::string json() const;
};
} // namespace df
