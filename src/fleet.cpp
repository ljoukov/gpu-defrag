#include "defrag/fleet.hpp"
#include <boost/json.hpp>
#include <set>

namespace df {
Fleet::Fleet(std::vector<Node> nodes) : nodes_(std::move(nodes)) {
    std::set<std::string> names;
    require(!nodes_.empty(), "no nodes");
    for (auto& node : nodes_) {
        require(!node.name.empty() && !node.origin.empty() && node.slots >= 1 && node.slots <= 32 &&
                    names.insert(node.name).second,
                "bad node configuration");
    }
}

unsigned Fleet::used(size_t index) const {
    unsigned slots = 0;
    for (const auto& [_, route] : routes_)
        slots += (route.active == index) + (route.staging == index) + (route.retiring == index);
    return slots;
}

bool Fleet::transferring(size_t index) const {
    for (const auto& [_, r] : routes_)
        if ((r.staging || r.retiring) && (r.active == index || r.staging == index || r.retiring == index))
            return true;
    return false;
}

std::optional<size_t> Fleet::available(std::optional<size_t> exclude) const {
    std::optional<size_t> best;
    // Pack into an existing allocation before waking another GPU.
    unsigned most_used = 0;
    for (size_t i = 0; i < nodes_.size(); ++i) {
        if (i == exclude || nodes_[i].draining || (exclude && transferring(i))) continue;
        auto load = used(i);
        if (load < nodes_[i].slots && (!best || load > most_used)) {
            best = i;
            most_used = load;
        }
    }
    return best;
}

Node Fleet::admit(const std::string& id) {
    std::lock_guard lock(mutex_);
    auto idx = available();
    require(idx.has_value(), "all slots busy or draining");
    auto [it, ok] = routes_.try_emplace(id);
    require(ok, "duplicate job ID");
    it->second.active = *idx;
    return nodes_.at(*idx);
}
void Fleet::erase(const std::string& id) {
    std::lock_guard lock(mutex_);
    routes_.erase(id);
}
void Fleet::request(const std::string& id, bool drain) {
    std::lock_guard lock(mutex_);
    auto& r = routes_.at(id);
    if (drain)
        nodes_[r.active].draining = true;
    else if (!r.staging && !r.retiring)
        r.move = true;
    r.retry_at = {};
}

std::optional<Node> Fleet::reserve(const std::string& id) {
    std::lock_guard lock(mutex_);
    auto& r = routes_.at(id);
    if (r.staging || r.retiring || (!r.move && !nodes_[r.active].draining) || Clock::now() < r.retry_at)
        return {};
    // Share the GPU among live jobs, but let only one shadow copy or replay
    // use a given device at a time. Remaining jobs continue on their owner.
    if (transferring(r.active)) return {};
    auto destination = available(r.active);
    if (!destination) return {};
    r.staging = destination;
    r.move = false;
    return nodes_[*destination];
}

bool Fleet::promote(const std::string& id) {
    std::lock_guard lock(mutex_);
    auto& r = routes_.at(id);
    if (!r.staging || nodes_[*r.staging].draining) return false;
    r.retiring = r.active;
    r.active = *r.staging;
    r.staging.reset();
    ++r.epoch;
    return true;
}
void Fleet::settled(const std::string& id, bool committed) {
    std::lock_guard lock(mutex_);
    auto& r = routes_.at(id);
    if (committed) {
        require(r.retiring.has_value(), "no lease to retire");
        r.retiring.reset();
    } else {
        r.staging.reset();
        r.retry_at = Clock::now() + std::chrono::seconds(10);
    }
}
void Fleet::progress(const Position& pos, std::string phase) {
    std::lock_guard lock(mutex_);
    auto& r = routes_.at(pos.job);
    require(pos.epoch == r.epoch && pos.next >= r.next, "route fence");
    r.next = pos.next;
    r.phase = std::move(phase);
}
bool Fleet::cordon(std::string_view name, bool drain) {
    std::lock_guard lock(mutex_);
    for (auto& node : nodes_) {
        if (node.name == name) {
            node.draining = drain;
            return true;
        }
    }
    return false;
}
std::string Fleet::json() const {
    std::lock_guard lock(mutex_);
    namespace j = boost::json;
    j::array nodes, jobs;
    for (size_t i = 0; i < nodes_.size(); ++i) {
        auto& n = nodes_[i];
        nodes.emplace_back(
            j::object{{"name", n.name}, {"slots", n.slots}, {"used", used(i)}, {"draining", n.draining}});
    }
    for (const auto& [id, r] : routes_) {
        jobs.emplace_back(j::object{{"id", id},
                                    {"node", nodes_[r.active].name},
                                    {"epoch", r.epoch},
                                    {"next", r.next},
                                    {"phase", r.phase},
                                    {"drain_pending", nodes_[r.active].draining},
                                    {"staging", r.staging ? nodes_[*r.staging].name : ""},
                                    {"retiring", r.retiring ? nodes_[*r.retiring].name : ""}});
    }
    return j::serialize(j::object{{"workers", std::move(nodes)}, {"calls", std::move(jobs)}});
}
} // namespace df
