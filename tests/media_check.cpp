#include "defrag/media.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <iostream>
#include <vector>

int main() try {
    using namespace df;
    Bytes pcm(frame_bytes);
    Media plain(false);
    require(plain.decode(pcm).data() == pcm.data() && plain.encode(pcm).data() == pcm.data(),
            "unnecessary PCM copy");
    if (!Media::available()) return 0;
    Media codec(true);
    bool rejected = false;
    try {
        codec.decode(pcm);
    } catch (const std::exception&) {
        rejected = true;
    }
    require(rejected, "accepted malformed Opus length");
    std::vector<int16_t> x(45 * frame_samples), y(x.size());
    size_t payload = 0;
    for (size_t i = 0; i < x.size(); ++i) {
        double t = double(i) / sample_rate;
        x[i] = int16_t((.6 + .35 * std::sin(10 * t)) * 15000 * std::sin(t * (1150 + 170 * t)));
    }
    for (size_t frame = 0; frame < 45; frame++) {
        std::memcpy(pcm.data(), x.data() + frame * frame_samples, frame_bytes);
        auto wire = codec.encode(pcm);
        require(wire.size() == (frame % 3 == 2 ? 560 : 520), "Opus cadence");
        payload += wire.size();
        auto out = codec.decode(wire);
        require(out.size() == frame_bytes, "Opus sample drift");
        std::memcpy(y.data() + frame * frame_samples, out.data(), frame_bytes);
    }
    require(payload == 24000, "unexpected speech bitrate");
    double xx = 0, yy = 0, xy = 0;
    // 160 samples of FIFO plus Opus restricted-low-delay's 60-sample lookahead.
    for (size_t i = 0; i + 220 < x.size(); i++) {
        double a = x[i], b = y[i + 220];
        xx += a * a;
        yy += b * b;
        xy += a * b;
    }
    double correlation = xy / std::sqrt(xx * yy);
    std::cout << "CBR 32 kbps, 220 samples of delay, correlation " << correlation << "\n";
    require(correlation > .94, "codec lost alignment or distorted the test tone");
} catch (const std::exception& e) {
    std::cerr << e.what() << std::endl;
    return 1;
}
