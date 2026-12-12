#include "defrag/bytes.hpp"

#include <cstdlib>
#include <fstream>
#include <memory>
#include <openssl/evp.h>
#include <openssl/rand.h>

namespace df {
Digest sha256(View bytes) {
    Digest out;
    require(EVP_Digest(bytes.data(), bytes.size(), out.data(), nullptr, EVP_sha256(), nullptr) == 1,
            "SHA-256 failed");
    return out;
}
std::string hex(View bytes) {
    constexpr char table[] = "0123456789abcdef";
    std::string result;
    result.reserve(2 * bytes.size());
    for (auto b : bytes) {
        result.push_back(table[b >> 4]);
        result.push_back(table[b & 15]);
    }
    return result;
}
std::string random_id() {
    std::array<uint8_t, 16> data;
    require(RAND_bytes(data.data(), data.size()) == 1, "random ID unavailable");
    return hex(data);
}
std::string file_hash(const std::string& path) {
    std::ifstream in(path, std::ios::binary);
    require(in.good(), "model file unavailable");
    std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> ctx(EVP_MD_CTX_new(), EVP_MD_CTX_free);
    require(ctx && EVP_DigestInit_ex(ctx.get(), EVP_sha256(), nullptr) == 1, "SHA-256 init");
    std::vector<char> block(1 << 20);
    while (in.read(block.data(), block.size()) || in.gcount()) {
        require(EVP_DigestUpdate(ctx.get(), block.data(), in.gcount()) == 1, "SHA-256 update");
    }
    require(in.eof(), "error reading model");
    Digest digest;
    require(EVP_DigestFinal_ex(ctx.get(), digest.data(), nullptr) == 1, "SHA-256 finalize");
    return hex(digest);
}
std::string env(const char* name, std::string fallback) {
    auto p = std::getenv(name);
    return p && *p ? p : fallback;
}
} // namespace df
