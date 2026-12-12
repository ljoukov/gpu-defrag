#pragma once

#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace df {
using Bytes = std::vector<uint8_t>;
using View = std::span<const uint8_t>;
using Digest = std::array<uint8_t, 32>;
using Clock = std::chrono::steady_clock;
using Time = Clock::time_point;
inline double ms_since(Time t) {
    return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}
inline void require(bool success, std::string_view error) {
    if (!success) throw std::runtime_error(std::string(error));
}
inline View bytes_of(std::string_view text) {
    return {reinterpret_cast<const uint8_t*>(text.data()), text.size()};
}
inline std::string string_of(View bytes) {
    return {reinterpret_cast<const char*>(bytes.data()), bytes.size()};
}
Digest sha256(View bytes);
std::string hex(View bytes);
std::string random_id();
std::string file_hash(const std::string& path);
std::string env(const char* name, std::string fallback = {});

// All fixed-width wire integers are little-endian. Blobs are length-prefixed.
// No deserialized C++ object representations or unbounded lengths.
class Writer {
    Bytes data_;

  public:
    explicit Writer(size_t reserve = 128) { data_.reserve(reserve); }
    void u8(uint8_t n) { data_.push_back(n); }
    void u32(uint32_t n) {
        for (int i = 0; i < 4; ++i)
            u8(n >> (8 * i));
    }
    void u64(uint64_t n) {
        u32(n);
        u32(n >> 32);
    }
    void raw(View bytes) { data_.insert(data_.end(), bytes.begin(), bytes.end()); }
    void blob(View bytes) {
        require(bytes.size() <= UINT32_MAX, "field too large");
        u32(static_cast<uint32_t>(bytes.size()));
        raw(bytes);
    }
    void str(std::string_view text) { blob(bytes_of(text)); }
    Bytes take() { return std::move(data_); }
};

class Reader {
    View data_;

  public:
    explicit Reader(View data) : data_(data) {}
    Reader(Bytes&&) = delete;
    View raw(size_t count) {
        require(count <= data_.size(), "truncated message");
        auto result = data_.first(count);
        data_ = data_.subspan(count);
        return result;
    }
    uint8_t u8() { return raw(1)[0]; }
    uint32_t u32() {
        auto b = raw(4);
        return uint32_t(b[0]) | uint32_t(b[1]) << 8 | uint32_t(b[2]) << 16 | uint32_t(b[3]) << 24;
    }
    uint64_t u64() {
        uint64_t lo = u32();
        return lo | (uint64_t(u32()) << 32);
    }
    View blob(size_t limit) {
        auto n = u32();
        require(n <= limit, "field exceeds limit");
        return raw(n);
    }
    std::string str(size_t limit = 4096) { return string_of(blob(limit)); }
    Digest digest() {
        Digest d;
        auto src = raw(d.size());
        std::memcpy(d.data(), src.data(), d.size());
        return d;
    }
    bool empty() const { return data_.empty(); }
    void finish() const { require(data_.empty(), "trailing bytes"); }
};
} // namespace df
