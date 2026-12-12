ARG GGML_IMAGE
ARG GPU_RUNTIME
FROM ${GGML_IMAGE} AS engine
FROM ubuntu:24.04 AS build
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates curl patch cmake ninja-build build-essential libssl-dev libboost-json1.83-dev pkg-config libopus-dev
WORKDIR /source
COPY scripts/fetch-dependency.sh scripts/prepare-haru.sh scripts/
COPY patches patches
RUN GGML_INSTALLED=1 scripts/prepare-haru.sh /opt/speech
COPY --from=engine /opt/ggml /opt/ggml
ENV LD_LIBRARY_PATH=/opt/ggml/lib
COPY CMakeLists.txt .
COPY src src
COPY include include
COPY tests tests
RUN cmake -G Ninja -B /build -DCMAKE_PREFIX_PATH=/opt/ggml -DSPEECH_INSTALLED_GGML=ON \
    -DDEFRAG_HARU=ON -DHARU_DIR=/opt/speech -DCMAKE_BUILD_TYPE=Release && \
    cmake --build /build -j 4 && ctest --test-dir /build --output-on-failure

FROM ubuntu:24.04 AS common
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates libopus0 libboost-json1.83.0 libssl3t64 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
USER 10001:10001

FROM common AS router
COPY --from=build /build/defrag-router /app/
ENTRYPOINT ["/app/defrag-router"]

FROM ${GPU_RUNTIME} AS worker
COPY cloud/licenses/ /app/licenses/
COPY --from=build /opt/speech/LICENSE /app/LICENSE.speech.cpp
COPY --from=build /build/defrag-worker /build/haru-check /app/
# Quantized CUDA matmul uses Q8 activations (mmq.cu in the pinned ggml).
ENV GGML_CUDA_MMQ_PREC=q8
ENTRYPOINT ["/app/defrag-worker"]
