#include "defrag/net.hpp"
#include <boost/asio/ip/tcp.hpp>
#include <boost/asio/ssl.hpp>
#include <boost/asio/ssl/host_name_verification.hpp>
#include <boost/beast/core.hpp>
#include <boost/beast/http.hpp>
#include <boost/beast/websocket.hpp>
#include <boost/beast/websocket/ssl.hpp>

#include <atomic>
#include <condition_variable>
#include <csignal>
#include <iostream>
#include <mutex>
#include <sys/socket.h>
#include <thread>

namespace df {
namespace {
namespace asio = boost::asio;
namespace ssl = asio::ssl;
namespace beast = boost::beast;
namespace http = beast::http;
namespace ws = beast::websocket;
using tcp = asio::ip::tcp;
using Socket = tcp::socket;
using Request = http::request<http::string_body>;
using namespace std::chrono_literals;

// A thread blocked inside a synchronous TLS read must not hold a GPU slot
// forever. shutdown() interrupts both directions without racing descriptor reuse.
// A watchdog is destroyed (and joined) before its socket is closed.
struct Interrupt {
    int fd;
    void operator()() const noexcept { ::shutdown(fd, SHUT_RDWR); }
};
class Watch {
    std::stop_callback<Interrupt> interrupt_;
    std::mutex mutex_;
    std::condition_variable changed_;
    Time end_ = Time::max();
    bool finished_ = false;
    std::thread timer_;

  public:
    explicit Watch(int fd, std::stop_token cancel = {})
        : interrupt_(cancel, Interrupt{fd}), timer_([this, fd] {
              std::unique_lock lock(mutex_);
              while (!finished_) {
                  auto deadline = end_;
                  if (deadline == Time::max())
                      changed_.wait(lock);
                  else if (changed_.wait_until(lock, deadline) == std::cv_status::timeout &&
                           Clock::now() >= end_) {
                      ::shutdown(fd, SHUT_RDWR);
                      break;
                  }
              }
          }) {}
    ~Watch() {
        {
            std::lock_guard lock(mutex_);
            finished_ = true;
            changed_.notify_one();
        }
        timer_.join();
    }
    void arm(int seconds) {
        std::lock_guard lock(mutex_);
        end_ = seconds > 0 ? Clock::now() + std::chrono::seconds(seconds) : Time::max();
        changed_.notify_one();
    }
};

std::shared_ptr<asio::io_context> context() {
    return std::make_shared<asio::io_context>();
}
Socket connect_tcp(asio::io_context& io, const std::string& host, const std::string& port) {
    tcp::resolver resolver(io);
    Socket socket(io);
    beast::error_code error = asio::error::timed_out;
    auto results = resolver.resolve(host, port);
    asio::async_connect(socket, results, [&](auto err, const auto&) { error = err; });
    io.restart();
    io.run_for(8s);
    if (!io.stopped()) {
        beast::error_code ec;
        socket.cancel(ec);
        io.run();
        throw std::runtime_error("connection timeout");
    }
    if (error) throw std::runtime_error("connect: " + error.message());
    socket.set_option(tcp::no_delay(true));
    return socket;
}

std::string credential(const std::string& origin) {
    if (auto token = env("DF_TOKEN"); !token.empty()) return token;
    require(!env("K_SERVICE").empty(), "set DF_TOKEN for remote service access");
    asio::io_context io;
    auto socket = connect_tcp(io, "metadata.google.internal", "80");
    Watch watch(socket.native_handle());
    watch.arm(4);
    Request r{http::verb::get,
              "/computeMetadata/v1/instance/service-accounts/default/identity?audience=" + origin +
                  "&format=full",
              11};
    r.set(http::field::host, "metadata.google.internal");
    r.set("Metadata-Flavor", "Google");
    http::write(socket, r);
    beast::flat_buffer data;
    http::response<http::string_body> reply;
    http::read(socket, data, reply);
    require(reply.result_int() == 200 && !reply.body().empty(), "worker identity token unavailable");
    return std::move(reply.body());
}

template <class Stream> class Connection final : public Channel {
    std::shared_ptr<asio::io_context> io_;
    ws::stream<Stream> socket_;
    Watch watch_;

  public:
    template <class... Args>
    Connection(std::shared_ptr<asio::io_context> io, Socket s, std::stop_token cancel, Args&&... args)
        : io_(std::move(io)), socket_(std::move(s), std::forward<Args>(args)...),
          watch_(beast::get_lowest_layer(socket_).native_handle(), cancel) {
        socket_.read_message_max(max_wire_message);
        socket_.binary(true);
        socket_.write_buffer_bytes(65536);
    }
    void finish() {
        // A bare TCP FIN can race the reverse proxy's final WebSocket frames.
        // Keep the stream open for the peer's closing handshake, with a bound.
        watch_.arm(3);
        beast::error_code ignored;
        socket_.close(ws::close_code::normal, ignored);
        watch_.arm(0);
    }
    void accept(const Request& req) {
        watch_.arm(8);
        socket_.accept(req);
        watch_.arm(0);
    }
    void open(const std::string& host, const std::string& path, const std::string& token, int timeout) {
        watch_.arm(timeout);
        if constexpr (!std::is_same_v<Stream, Socket>) {
            auto& tls = socket_.next_layer();
            require(SSL_set_tlsext_host_name(tls.native_handle(), host.c_str()) == 1, "TLS hostname");
            tls.set_verify_mode(ssl::verify_peer);
            tls.set_verify_callback(ssl::host_name_verification(host));
            tls.handshake(ssl::stream_base::client);
            socket_.set_option(ws::stream_base::decorator(
                [token](ws::request_type& req) { req.set(http::field::authorization, "Bearer " + token); }));
        }
        ws::response_type answer;
        try {
            socket_.handshake(answer, host, path);
        } catch (const std::exception& e) {
            throw std::runtime_error("upgrade HTTP " + std::to_string(answer.result_int()) + " " + e.what());
        }
        watch_.arm(0);
    }
    void send(View data, int seconds) override {
        watch_.arm(seconds);
        socket_.write(asio::buffer(data.data(), data.size()));
        watch_.arm(0);
    }
    Bytes receive(int seconds) override {
        beast::flat_buffer b;
        watch_.arm(seconds);
        socket_.read(b);
        watch_.arm(0);
        require(socket_.got_binary(), "binary frames required");
        Bytes msg(b.size());
        asio::buffer_copy(asio::buffer(msg), b.data());
        return msg;
    }
};

void handle(std::shared_ptr<asio::io_context> io, Socket socket, const HttpFn& http_fn,
            const SocketFn& ws_fn) {
    beast::flat_buffer buf;
    http::request_parser<http::string_body> parser;
    parser.body_limit(4096);
    {
        Watch watch(socket.native_handle());
        watch.arm(10);
        http::read(socket, buf, parser);
    }
    const auto& req = parser.get();
    std::string path(req.target());
    if (ws::is_upgrade(req) && req.method() == http::verb::get) {
        Connection<Socket> link(std::move(io), std::move(socket), {});
        link.accept(req);
        ws_fn(path, link);
        link.finish();
    } else {
        auto response = http_fn(std::string(req.method_string()), path);
        http::response<http::string_body> reply{static_cast<http::status>(response.status), 11};
        reply.set(http::field::content_type, "application/json");
        reply.set(http::field::cache_control, "no-store");
        reply.keep_alive(false);
        reply.body() = std::move(response.body);
        reply.prepare_payload();
        Watch watch(socket.native_handle());
        watch.arm(5);
        http::write(socket, reply);
    }
}
} // namespace

void set_signal_handlers() {
    std::signal(SIGPIPE, SIG_IGN);
}

Link dial(const std::string& origin, const std::string& path, int startup_seconds, std::stop_token cancel) {
    require(!cancel.stop_requested(), "dial cancelled");
    auto io = context();
    if (origin.starts_with("http://127.0.0.1:") || origin.starts_with("http://localhost:")) {
        auto host = origin.substr(7);
        auto s = connect_tcp(*io, "127.0.0.1", host.substr(host.find(':') + 1));
        auto conn = std::make_unique<Connection<Socket>>(io, std::move(s), cancel);
        conn->open(host, path, "", startup_seconds);
        return conn;
    }
    require(origin.starts_with("https://") && origin.ends_with(".run.app") &&
                origin.find_first_not_of("0123456789abcdefghijklmnopqrstuvwxyz-.", 8) == std::string::npos,
            "expected a Google Cloud Run origin or loopback HTTP port");
    auto host = origin.substr(8);
    auto token = credential(origin);
    auto socket = connect_tcp(*io, host, "443");
    static ssl::context tls = [] {
        ssl::context c(ssl::context::tls_client);
        c.set_default_verify_paths();
        return c;
    }();
    auto conn = std::make_unique<Connection<ssl::stream<Socket>>>(io, std::move(socket), cancel, tls);
    conn->open(host, path, token, startup_seconds);
    return conn;
}

void serve(uint16_t port, const HttpFn& http_fn, const SocketFn& ws_fn) {
    set_signal_handlers();
    auto io = context();
    const bool cloud = !env("K_SERVICE").empty();
    tcp::acceptor acceptor(*io,
                           {cloud ? asio::ip::address_v4::any() : asio::ip::address_v4::loopback(), port});
    std::cerr << "Listening on " << acceptor.local_endpoint() << std::endl;
    static std::atomic<int> open{0};
    while (true) {
        auto socket = acceptor.accept();
        if (open.load() >= 64) continue;
        socket.set_option(tcp::no_delay(true));
        ++open;
        std::thread([io, socket = std::move(socket), http_fn, ws_fn]() mutable {
            try {
                handle(io, std::move(socket), http_fn, ws_fn);
            } catch (const std::exception& e) {
                std::cerr << "connection ended: " << e.what() << std::endl;
            }
            --open;
        }).detach();
    }
}
} // namespace df
