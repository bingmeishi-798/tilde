FROM golang:1.26.10-bookworm AS build
ENV CGO_ENABLED=0
WORKDIR /src

# Module downloads go through proxy.golang.org by default. That CDN answers with
# HTTP/2 INTERNAL_ERROR on large zips from some networks, which aborts
# `go build` after the dependencies already downloaded. GOPROXY points at a
# reachable proxy and GODEBUG turns off HTTP/2 for the module fetches.
ARG GOPROXY=https://goproxy.cn,direct
ENV GOPROXY=${GOPROXY} GODEBUG=http2client=0
# Optional apt mirror for the runtime stage; see systems/Dockerfile.
ARG DEBIAN_MIRROR=

# Both upstreams are fetched as the pinned commit's tarball rather than with
# `git fetch`: some networks cannot reach github.com over Git at all, while
# codeload answers plain HTTPS.
#
# The upstream build scripts (buildscripts/gen-ldflags.go) embed `git log`'s
# output, so they cannot run in an extracted tarball. The commit is pinned here
# instead, and the flags below are the exact set those scripts generate for it:
#   Version, CopyrightYear, ReleaseTag, CommitID, ShortCommitID
# (minio also stamps GOPATH/GOROOT). `scripts/verify-storage-pins.sh` re-derives
# them from the tags so a version bump cannot silently drift.

FROM build AS minio-build
ARG MINIO_VERSION=2025-09-07T16:13:09Z
ARG MINIO_COMMIT=01ce918d8279a20e4706b96a64396146894adee4
ARG MINIO_SHORT_COMMIT=01ce918d8279
RUN curl -fsSL --retry 10 --retry-all-errors --retry-delay 3 --connect-timeout 30 \
      "https://codeload.github.com/minio/minio/tar.gz/${MINIO_COMMIT}" \
      -o /tmp/minio.tar.gz \
    && tar -xzf /tmp/minio.tar.gz -C /src --strip-components=1 \
    && rm /tmp/minio.tar.gz
# Prefetch modules in their own layer: a retry then resumes the module cache
# instead of re-downloading every zip, and a DNS or proxy hiccup on one package
# does not lose the work already done.
RUN set -eu; ok=0; \
    for i in 1 2 3 4 5; do \
      if go mod download all; then ok=1; break; fi; \
      echo "go mod download: attempt $i failed, retrying" >&2; sleep 5; \
    done; \
    [ "$ok" = 1 ] || { echo "go mod download failed after 5 attempts" >&2; exit 1; }
RUN go build -p 2 -trimpath \
      -ldflags "-s -w \
        -X github.com/minio/minio/cmd.Version=${MINIO_VERSION} \
        -X github.com/minio/minio/cmd.CopyrightYear=2025 \
        -X github.com/minio/minio/cmd.ReleaseTag=RELEASE.2025-09-07T16-13-09Z \
        -X github.com/minio/minio/cmd.CommitID=${MINIO_COMMIT} \
        -X github.com/minio/minio/cmd.ShortCommitID=${MINIO_SHORT_COMMIT} \
        -X github.com/minio/minio/cmd.GOPATH=${GOPATH} \
        -X github.com/minio/minio/cmd.GOROOT=${GOROOT}" \
      -o /out/minio .

FROM build AS mc-build
ARG MC_VERSION=2025-08-13T08:35:41Z
ARG MC_COMMIT=d6541ea280b73a834b64d4097e21f2be77676104
ARG MC_SHORT_COMMIT=d6541ea280b7
RUN curl -fsSL --retry 10 --retry-all-errors --retry-delay 3 --connect-timeout 30 \
      "https://codeload.github.com/minio/mc/tar.gz/${MC_COMMIT}" \
      -o /tmp/mc.tar.gz \
    && tar -xzf /tmp/mc.tar.gz -C /src --strip-components=1 \
    && rm /tmp/mc.tar.gz
RUN set -eu; ok=0; \
    for i in 1 2 3 4 5; do \
      if go mod download all; then ok=1; break; fi; \
      echo "go mod download: attempt $i failed, retrying" >&2; sleep 5; \
    done; \
    [ "$ok" = 1 ] || { echo "go mod download failed after 5 attempts" >&2; exit 1; }
RUN go build -p 2 -trimpath \
      -ldflags "-s -w \
        -X github.com/minio/mc/cmd.Version=${MC_VERSION} \
        -X github.com/minio/mc/cmd.CopyrightYear=2025 \
        -X github.com/minio/mc/cmd.ReleaseTag=RELEASE.2025-08-13T08-35-41Z \
        -X github.com/minio/mc/cmd.CommitID=${MC_COMMIT} \
        -X github.com/minio/mc/cmd.ShortCommitID=${MC_SHORT_COMMIT}" \
      -o /out/mc .

FROM debian:bookworm-slim AS runtime
ARG DEBIAN_MIRROR
RUN if [ -n "$DEBIAN_MIRROR" ]; then \
      sed -i "s|http://deb.debian.org|$DEBIAN_MIRROR|g" /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get -o Acquire::Retries=8 -o Acquire::http::Timeout=60 update \
    && apt-get -o Acquire::Retries=8 -o Acquire::http::Timeout=60 install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

FROM runtime AS minio
COPY --from=minio-build /out/minio /usr/bin/minio
COPY --from=minio-build /src/LICENSE /licenses/LICENSE
ENTRYPOINT ["minio"]
CMD ["server", "/data"]

FROM runtime AS mc
COPY --from=mc-build /out/mc /usr/bin/mc
COPY --from=mc-build /src/LICENSE /src/CREDITS /licenses/
ENTRYPOINT ["mc"]