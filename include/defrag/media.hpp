#pragma once
#include "defrag/model.hpp"

namespace df {
// Runs once at the stable ingress. The job and the migration journal always
// see PCM. The returned views live until the next call in that direction.
class Media {
    struct Opus;
    std::unique_ptr<Opus> state_;

  public:
    explicit Media(bool compressed);
    ~Media();
    static bool available();
    View decode(View packets);
    View encode(View pcm);
};
} // namespace df
