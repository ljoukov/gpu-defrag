#include "defrag/media.hpp"

#include <algorithm>
#include <bit>
#ifdef DF_OPUS
#include <opus.h>
#endif

namespace df {
#ifdef DF_OPUS
namespace {
// CBR keeps both directions well below the PCM bandwidth. 3200 input samples
// do not divide evenly into 240-sample Opus packets. Send 13, 13, 14 packets
// with continuous codec state, carrying 80, 160, 0 samples on the encoder.
// The complementary 160-sample FIFO at the decoder is primed only once.
constexpr size_t block = 240, packet = 40;
static_assert(std::endian::native == std::endian::little);
static_assert(frame_samples % block == 80);
} // namespace
struct Media::Opus {
    std::unique_ptr<OpusEncoder, decltype(&opus_encoder_destroy)> enc{nullptr, opus_encoder_destroy};
    std::unique_ptr<OpusDecoder, decltype(&opus_decoder_destroy)> dec{nullptr, opus_decoder_destroy};
    size_t pending = 0, primed = 160;
    std::array<int16_t, frame_samples + block> input{}, output{};
    std::array<int16_t, block> saved{};
    std::array<uint8_t, 14 * packet> payload{};
    Opus() {
        int code;
        enc.reset(opus_encoder_create(sample_rate, 1, OPUS_APPLICATION_RESTRICTED_LOWDELAY, &code));
        require(code == OPUS_OK && enc, "Opus encoder unavailable");
        dec.reset(opus_decoder_create(sample_rate, 1, &code));
        require(code == OPUS_OK && dec, "Opus decoder unavailable");
        require(opus_encoder_ctl(enc.get(), OPUS_SET_BITRATE(32000)) == OPUS_OK &&
                    opus_encoder_ctl(enc.get(), OPUS_SET_VBR(0)) == OPUS_OK,
                "Opus settings");
    }
    View encode(View pcm) {
        std::memcpy(input.data() + pending, pcm.data(), frame_bytes);
        auto total = pending + frame_samples;
        auto count = total / block;
        for (size_t i = 0; i < count; i++) {
            auto n =
                opus_encode(enc.get(), input.data() + i * block, block, payload.data() + i * packet, packet);
            require(n == int(packet), "unexpected compressed frame");
        }
        pending = total - count * block;
        std::copy_n(input.data() + count * block, pending, input.data());
        return View(payload.data(), count * packet);
    }
    View decode(View packets) {
        const auto count = (frame_samples - primed + block - 1) / block;
        require(packets.size() == count * packet, "wrong Opus payload size");
        std::copy_n(saved.begin(), primed, output.begin());
        for (size_t i = 0; i < count; i++) {
            auto data = packets.data() + i * packet;
            require(opus_packet_get_nb_samples(data, packet, sample_rate) == int(block),
                    "wrong Opus duration");
            auto n = opus_decode(dec.get(), data, packet, output.data() + primed + i * block, block, 0);
            require(n == int(block), "Opus decode failed");
        }
        primed = primed + count * block - frame_samples;
        std::copy_n(output.data() + frame_samples, primed, saved.data());
        return View(reinterpret_cast<const uint8_t*>(output.data()), frame_bytes);
    }
};
bool Media::available() {
    return true;
}
#else
struct Media::Opus {};
bool Media::available() {
    return false;
}
#endif
Media::Media(bool compressed) {
    if (compressed) {
        require(available(), "Opus is unavailable on this router");
        state_ = std::make_unique<Opus>();
    }
}
Media::~Media() = default;
View Media::decode(View input) {
#ifdef DF_OPUS
    if (state_) return state_->decode(input);
#endif
    require(input.size() == frame_bytes, "bad PCM frame");
    return input;
}
View Media::encode(View pcm) {
    require(pcm.size() == frame_bytes, "bad PCM frame");
#ifdef DF_OPUS
    if (state_) return state_->encode(pcm);
#endif
    return pcm;
}
} // namespace df
