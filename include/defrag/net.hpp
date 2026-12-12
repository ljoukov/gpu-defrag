#pragma once
#include "defrag/bytes.hpp"

#include <functional>
#include <memory>
#include <stop_token>

namespace df {
// One owner per channel. Calls are synchronous and deadline bounded. All media,
// snapshots and replies use binary frames. JSON is confined to the external API.
struct Channel {
    virtual ~Channel() = default;
    virtual Bytes receive(int timeout_seconds = 15) = 0;
    virtual void send(View bytes, int timeout_seconds = 15) = 0;
    void text(std::string_view s) { send(bytes_of(s)); }
};
using Link = std::unique_ptr<Channel>;
// Small messages limit the burst of bulk data queued ahead of a live
// reply. Initialization can be larger than a checkpoint block.
constexpr size_t chunk_size = 128 << 10;
constexpr size_t max_wire_message = (512 << 10) + 4096;
Link dial(const std::string& origin, const std::string& path, int startup_seconds = 180,
          std::stop_token cancel = {});
struct Response {
    unsigned status;
    std::string body;
};
using HttpFn = std::function<Response(std::string_view method, std::string_view path)>;
using SocketFn = std::function<void(std::string_view path, Channel& peer)>;
void serve(uint16_t port, const HttpFn& http, const SocketFn& websocket);
void set_signal_handlers();
} // namespace df
