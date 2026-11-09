# Tilde systems 鈥?one image and one `tilde` umbrella release containing every
# subsystem. Each pod starts only the subset selected by `TILDE_SUBSYSTEMS`.
# The built-in Docker healthcheck below targets Salix; deployments that omit
# Salix must override it with the selected subsystem's health endpoint.
#
# Stage 1 builds the OTP release; stage 2 is the slim runtime. Build from the
# systems/ repository root:
#
#   docker build -f systems/Dockerfile -t tilde .
#
# See DEPLOYMENT.md for required environment and topology.

# Some networks get a 502 from the deb.debian.org CDN while a regional mirror
# answers. Set DEBIAN_MIRROR to a Debian mirror root (for example
# https://mirrors.tuna.tsinghua.edu.cn) to rewrite both the main and the
# security suite before the first apt-get. Empty keeps the image defaults.
ARG DEBIAN_MIRROR=

# ---- Cloud SQL Proxy builder -----------------------------------------------
# Build the official proxy v2.25.4 from its pinned release commit with a patched
# Go toolchain. This release contains the reviewed upstream dependency updates
# for gRPC 1.83.2 and golang.org/x/crypto 0.55.0. A build module raises
# golang.org/x/net to 0.60.0 for CVE-2026-78669; v2.26.0 still pins 0.59.0.
FROM golang:1.26.10-trixie AS cloud-sql-proxy-builder
ARG GOPROXY=
ENV GOPROXY=${GOPROXY}

ARG CLOUD_SQL_PROXY_VERSION=7905bdd628cd80cfb15714a7197f5bbd4a49d844
ARG CLOUD_SQL_PROXY_X_NET_VERSION=v0.60.0
WORKDIR /src/cloud-sql-proxy
RUN go mod init cloud-sql-proxy-build \
    && go get \
      github.com/GoogleCloudPlatform/cloud-sql-proxy/v2@${CLOUD_SQL_PROXY_VERSION} \
      golang.org/x/net@${CLOUD_SQL_PROXY_X_NET_VERSION} \
    && CGO_ENABLED=0 go build -trimpath -o /out/cloud-sql-proxy \
      github.com/GoogleCloudPlatform/cloud-sql-proxy/v2

# ---- Subscription worker builder ------------------------------------------
FROM golang:1.26.10-trixie AS subscription-worker-builder
ARG GOPROXY=
ENV GOPROXY=${GOPROXY}
WORKDIR /src
COPY systems/account-proxy/go.mod systems/account-proxy/go.sum systems/account-proxy/bootstrap.sh ./
# The pinned CLIProxyAPI fork is a Git-only dependency (see go.mod's replace).
# bootstrap.sh unpacks this vendored archive when it is present, so the image
# builds without a Git transport to github.com.
COPY systems/account-proxy/upstream ./upstream
COPY systems/account-proxy/patches ./patches
RUN ./bootstrap.sh && go mod download
COPY systems/account-proxy/*.go ./
COPY systems/account-proxy/cmd ./cmd
RUN CGO_ENABLED=0 go build -trimpath -o /subscription_worker ./cmd/salix-account-proxy

# ---- Profiles NIF builder --------------------------------------------------
# The Profiles' logic Tilde and its stations share (systems/profiles), as
# SalixAgent.Profiles.Native loads it. Only its sources are copied, so the
# layer is rebuilt when they change and not otherwise.
FROM rust:1.95.0-slim-trixie AS profiles-nif-builder
WORKDIR /src
COPY systems/profiles/Cargo.toml systems/profiles/sources.json profiles/
COPY systems/profiles/src profiles/src
COPY systems/profiles/nif/Cargo.toml systems/profiles/nif/Cargo.lock profiles/nif/
COPY systems/profiles/nif/src profiles/nif/src
RUN cargo build --release --locked --manifest-path profiles/nif/Cargo.toml \
    && cp profiles/nif/target/release/libtilde_profiles_nif.so /tilde_profiles_nif.so

# ---- Tailcat gateway builder ----------------------------------------------
# One process per Salix node for outbound SSH over Tailcat
# (SalixAgent.Tailcat.Gateway). Only the gateway command ships; the test peer
# stays out of the image.
FROM golang:1.27.3-trixie AS tailcat-gateway-builder
ARG GOPROXY=
ENV GOPROXY=${GOPROXY}
WORKDIR /src
COPY systems/tailcat-gateway/go.mod systems/tailcat-gateway/go.sum ./
RUN go mod download
COPY systems/tailcat-gateway/*.go ./
COPY systems/tailcat-gateway/cmd/salix-tailcat-gateway ./cmd/salix-tailcat-gateway
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /tailcat_gateway ./cmd/salix-tailcat-gateway

# ---- Tailnet gateway builder -----------------------------------------------
# One process per Salix node for the tailnet nodes of the Agent Groups that
# node owns (SalixAgent.Tailnet.Gateway).
FROM golang:1.27.3-trixie AS tailnet-gateway-builder
ARG GOPROXY=
ENV GOPROXY=${GOPROXY}
WORKDIR /src
COPY systems/tailnet-gateway/go.mod systems/tailnet-gateway/go.sum ./
RUN go mod download
COPY systems/tailnet-gateway/*.go ./
COPY systems/tailnet-gateway/cmd/salix-tailnet-gateway ./cmd/salix-tailnet-gateway
RUN CGO_ENABLED=0 go build -trimpath -ldflags='-s -w' -o /tailnet_gateway ./cmd/salix-tailnet-gateway

# ---- spinfoam fetcher -------------------------------------------------------
# The userspace eBPF runtime behind Agent background Loops
# (docs/salix/task-dynamic-workflow.md). The prebuilt release pinned in
# systems/native/spinfoam/SPINFOAM_VERSION is downloaded and verified against
# the pinned SHA256SUMS; the Elixir stage bundles the binary into
# salix_agent's priv/ exactly like the subscription worker. The binary embeds
# its C compiler, so no toolchain is involved at any stage.
FROM debian:trixie-slim AS spinfoam-fetcher
ARG DEBIAN_MIRROR
COPY systems/scripts/apt-install.sh /usr/local/bin/apt-install
RUN chmod +x /usr/local/bin/apt-install && apt-install ca-certificates curl
WORKDIR /src
# Copy the whole pin directory: the release archive is staged there when the
# host wants an offline build, and copying a fixed file list would make the
# layer break on checkouts that only carry the pin.
COPY systems/native/spinfoam/ ./native/spinfoam/
RUN ./native/spinfoam/fetch.sh OUT=/out/spinfoam

# The locked SILK v3 decoder (systems/runtime-images/runtime-dependencies.lock.json,
# the one the Cloud VM images build): audio.transcribe decodes WeChat and QQ
# voice messages with it, since ffmpeg has no SILK decoder.
FROM debian:trixie-slim AS silk-decoder-builder
ARG DEBIAN_MIRROR
COPY systems/scripts/apt-install.sh /usr/local/bin/apt-install
RUN chmod +x /usr/local/bin/apt-install \
    && apt-install ca-certificates curl gcc g++ jq make openssl
COPY systems/runtime-images/runtime-dependencies.lock.json /tmp/runtime-dependencies.lock.json
# A checkout may stage the pinned archive to build without reaching codeload.
# The digest in the lock file is checked either way, so a local copy that does
# not match is rejected rather than trusted.
COPY systems/runtime-images/archives/ /tmp/archives/
RUN set -eu; \
    tarball="$(jq -er .silkV3Decoder.tarball /tmp/runtime-dependencies.lock.json)"; \
    integrity="$(jq -er .silkV3Decoder.integrity /tmp/runtime-dependencies.lock.json)"; \
    if [ -f /tmp/archives/silk-v3-decoder.tar.gz ]; then \
      cp /tmp/archives/silk-v3-decoder.tar.gz /tmp/silk.tgz; \
    else \
      curl --fail --location --silent --show-error \
        --retry 10 --retry-all-errors --retry-delay 3 --connect-timeout 30 \
        "${tarball}" --output /tmp/silk.tgz; \
    fi; \
    printf '%s' "${integrity#sha512-}" | base64 --decode >/tmp/silk.expected; \
    openssl dgst -sha512 -binary /tmp/silk.tgz | cmp /tmp/silk.expected -; \
    mkdir /tmp/silk && tar -xzf /tmp/silk.tgz -C /tmp/silk --strip-components=1; \
    make -C /tmp/silk/silk lib decoder; \
    install -D -m 0755 /tmp/silk/silk/decoder /out/silk-v3-decoder

# ---- Stage 1: Elixir release builder -------------------------------------
# ---- BFT dashboard builder -------------------------------------------------
# The React dashboard (clients/apps/bft) builds into
# systems/apps/bridge_for_teams_web/priv/static/bft; Phoenix serves it
# same-origin. Only the app's workspace dependency graph is installed.
FROM node:24-trixie-slim AS bft-dashboard-builder
WORKDIR /src
ARG NPM_REGISTRY=https://registry.npmjs.org/
RUN npm install -g pnpm@10.25.0 --registry "$NPM_REGISTRY"
# A slow link drops individual package downloads while the rest of the graph is
# in flight. The defaults (10 s connection, 60 s total, 2 retries) are sized for
# a registry on the same network as the builder, not for a cross-border one.
ARG PNPM_FETCH_RETRIES=6
ARG PNPM_FETCH_TIMEOUT=180000
ARG PNPM_FETCH_RETRY_MAXTIMEOUT=600000
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
COPY clients ./clients
RUN pnpm config set registry "$NPM_REGISTRY" \
    && pnpm config set fetch-retries "$PNPM_FETCH_RETRIES" \
    && pnpm config set fetch-timeout "$PNPM_FETCH_TIMEOUT" \
    && pnpm config set fetch-retry-maxtimeout "$PNPM_FETCH_RETRY_MAXTIMEOUT" \
    && pnpm install --frozen-lockfile --ignore-scripts --filter "@tilde/bft..."
RUN pnpm --filter @tilde/i18n compile && pnpm --filter @tilde/bft build

FROM hexpm/elixir:1.20.1-erlang-29.0.2-debian-trixie-20260610-slim AS elixir-builder

ARG DEBIAN_MIRROR

ARG TILDE_LOCAL_RECOMMENDATION_MOCK=false

ENV MIX_ENV=prod \
    LANG=C.UTF-8

COPY systems/scripts/apt-install.sh /usr/local/bin/apt-install
RUN chmod +x /usr/local/bin/apt-install \
    && apt-install build-essential git ca-certificates nodejs npm curl cmake pkg-config \
      libuv1-dev libssl-dev libsodium-dev libopus-dev libsrtp2-dev zstd

# ex_sctp builds a Rust NIF; use the same toolchain as CI.
ENV RUSTUP_HOME=/opt/rustup CARGO_HOME=/opt/cargo
ENV PATH="/opt/cargo/bin:${PATH}"
# RUSTUP_DIST_SERVER points rustup at a mirror root. The default
# (https://static.rust-lang.org) drops TLS on long downloads from some
# networks, which kills the toolchain install mid-build. Empty keeps upstream.
ARG RUSTUP_DIST_SERVER=
RUN set -eux; \
    if [ -n "$RUSTUP_DIST_SERVER" ]; then export RUSTUP_DIST_SERVER; fi; \
    curl -fsSL --retry 10 --retry-all-errors --retry-delay 3 --connect-timeout 30 \
      https://sh.rustup.rs -o /tmp/rustup-init.sh; \
    sh /tmp/rustup-init.sh -y --no-modify-path --profile minimal --default-toolchain 1.96.0; \
    rm /tmp/rustup-init.sh

WORKDIR /app

# Lean is a build dependency. The runtime image receives only the static NIF.
# A build that stages `native/verified_kernel/priv/verified_kernel.so` and sets
# VERIFIED_KERNEL_PREBUILT=1 skips the toolchain download; the Mix compiler
# reuses the NIF (`Mix.Tasks.Compile.VerifiedKernel`). The default keeps the
# source build.
ARG VERIFIED_KERNEL_PREBUILT=0
ENV ELAN_HOME=/opt/elan
ENV PATH="/opt/elan/bin:${PATH}"
COPY systems/native/verified_kernel/lean-toolchain /tmp/lean-toolchain
COPY systems/native/verified_kernel/scripts/install-toolchain.sh /tmp/install-lean-toolchain.sh
RUN if [ "$VERIFIED_KERNEL_PREBUILT" != "1" ]; then bash /tmp/install-lean-toolchain.sh /tmp/lean-toolchain; fi
ENV VERIFIED_KERNEL_PREBUILT=${VERIFIED_KERNEL_PREBUILT}
# Build precompiled Rustler NIFs (mdex_native) from their crate sources instead
# of downloading release assets from github.com. The builder already has Rust.
ENV RUSTLER_PRECOMPILED_FORCE_BUILD=1

# Hex and Rebar come from builds.hex.pm; the mirror CDN occasionally closes the
# connection mid-handshake, so retry instead of failing the whole build.
COPY systems/scripts/install-mix-tools.sh /usr/local/bin/install-mix-tools
RUN chmod +x /usr/local/bin/install-mix-tools && install-mix-tools

# Delay the capability input until after the OS/toolchain layer so toggling a
# local-only compile feature does not invalidate package installation.
ENV TILDE_LOCAL_RECOMMENDATION_MOCK=${TILDE_LOCAL_RECOMMENDATION_MOCK}

# Dependency layer (cached on mix.lock + per-app mix.exs).
COPY systems/mix.exs systems/mix.lock ./
COPY systems/apps/alert_router/mix.exs apps/alert_router/
COPY systems/apps/tilde/mix.exs apps/tilde/
COPY systems/apps/tilde_log/mix.exs apps/tilde_log/
COPY systems/apps/tilde_ssh/mix.exs apps/tilde_ssh/
COPY systems/apps/tilde_tui/mix.exs apps/tilde_tui/
COPY systems/apps/systems_observability/mix.exs apps/systems_observability/
COPY systems/apps/systems_clock/mix.exs apps/systems_clock/
COPY systems/apps/systems_runtime/mix.exs apps/systems_runtime/
COPY systems/apps/billing_core/mix.exs apps/billing_core/
COPY systems/apps/billing_commerce/mix.exs apps/billing_commerce/
COPY systems/apps/billing_stripe/mix.exs apps/billing_stripe/
COPY systems/apps/tilde_core/mix.exs apps/tilde_core/
COPY systems/apps/tilde_web/mix.exs apps/tilde_web/
COPY systems/apps/salix_store/mix.exs apps/salix_store/
COPY systems/apps/salix_calendar/mix.exs apps/salix_calendar/
COPY systems/apps/salix_agent/mix.exs apps/salix_agent/
COPY systems/apps/salix_ifc/mix.exs apps/salix_ifc/
COPY systems/apps/salix_cluster/mix.exs apps/salix_cluster/
COPY systems/apps/salix_web/mix.exs apps/salix_web/
COPY systems/apps/salix_llm/mix.exs apps/salix_llm/
COPY systems/apps/salix_im/mix.exs apps/salix_im/
COPY systems/apps/salix_env/mix.exs apps/salix_env/
COPY systems/apps/salix_analytics/mix.exs apps/salix_analytics/
COPY systems/apps/salix_migrate/mix.exs apps/salix_migrate/
COPY systems/apps/salix_media/mix.exs apps/salix_media/
COPY systems/apps/salix_meet/mix.exs apps/salix_meet/
COPY systems/apps/salix_meet_native/mix.exs apps/salix_meet_native/
COPY systems/apps/tilde_sherpa_asr/mix.exs apps/tilde_sherpa_asr/
COPY systems/apps/salix_voice/mix.exs apps/salix_voice/
COPY systems/apps/salix_signal/mix.exs apps/salix_signal/
COPY systems/apps/salix_signal_proto/mix.exs apps/salix_signal_proto/
COPY systems/apps/salix_mcp/mix.exs apps/salix_mcp/
COPY systems/apps/bridge_for_teams_core/mix.exs apps/bridge_for_teams_core/
COPY systems/apps/bridge_for_teams_web/mix.exs apps/bridge_for_teams_web/
COPY systems/config/config.exs config/
# Compile-time inputs that umbrella apps read while compiling 鈥?must be present
# BEFORE deps.compile (umbrella apps compile as path deps there), not just
# before the later `mix compile`:
#   * native/ 鈥?the verified kernel path dependency and the spinfoam fetch
#     script (`apps/salix_agent`'s `:spinfoam` compiler is a no-op here
#     because the fetch stage supplies the binary).
#   * salix_signal_proto's Makefile and C sources 鈥?its libsodium NIF builds
#     whenever the app compiles, including as an in-umbrella dependency.
#     salix_signal's libopus NIF (call media) likewise.
COPY systems/native native
COPY systems/apps/salix_signal_proto/Makefile apps/salix_signal_proto/Makefile
COPY systems/apps/salix_signal_proto/c_src apps/salix_signal_proto/c_src
COPY systems/apps/salix_signal/Makefile apps/salix_signal/Makefile
COPY systems/apps/salix_signal/c_src apps/salix_signal/c_src
COPY systems/connector/mac-mini-provisioner-install.sh connector/mac-mini-provisioner-install.sh
COPY systems/runtime-images/runtime-dependencies.lock.json runtime-images/runtime-dependencies.lock.json
COPY systems/private private
# A build host may stage the prebuilt NIF under `systems/private`; it takes
# precedence over the source build that the `VERIFIED_KERNEL_PREBUILT` path
# above skipped.
RUN mkdir -p native/verified_kernel/priv \
    && if [ -f private/verified_kernel.so ]; then \
         cp private/verified_kernel.so native/verified_kernel/priv/verified_kernel.so; \
       fi
# FetchContent sources for the verified kernel. Every later Mix invocation that
# reconfigures CMake (deps.compile, assets.setup, mix compile) reads this, so it
# is an image-wide env var rather than a prefix on one command. Staged archives
# are keyed by the URL digest; a missing entry falls back to a download.
ENV TILDE_TOOL_CACHE=/app/native/verified_kernel/.tool-cache
# Hex fetches dependencies over the same CDN that drops connections; retry the
# fetch rather than the whole dependency layer.
RUN set -eu; ok=0; \
    for i in 1 2 3 4 5; do \
      if mix deps.get --only prod; then ok=1; break; fi; \
      echo "mix deps.get: attempt $i failed, retrying" >&2; sleep 5; \
    done; \
    [ "$ok" = 1 ] || { echo "mix deps.get failed after 5 attempts" >&2; exit 1; }; \
    mix deps.compile

# Source + release.
COPY systems/config config
COPY systems/apps apps
COPY --from=subscription-worker-builder /subscription_worker apps/salix_agent/priv/subscription_worker
COPY --from=tailcat-gateway-builder /tailcat_gateway apps/salix_agent/priv/tailcat_gateway
COPY --from=tailnet-gateway-builder /tailnet_gateway apps/salix_agent/priv/tailnet_gateway
COPY --from=spinfoam-fetcher /out/spinfoam apps/salix_agent/priv/spinfoam
COPY --from=profiles-nif-builder /tilde_profiles_nif.so apps/salix_agent/priv/native/tilde_profiles_nif.so
# TildeWeb.RecommendationRuntime embeds the versioned recommendation template
# catalog at compile time. Keep the repository-level catalog as the SSOT and
# make that external resource available at the same absolute path produced by
# its source-tree-relative lookup inside this builder (`/resources/...`).
COPY resources/salix-system-files/recommendation-template-catalog.v1.json /resources/salix-system-files/recommendation-template-catalog.v1.json
# ProactiveWatch embeds the Skill's Loop program from the same resource root.
COPY resources/salix-system-files/skills/proactive/scripts/watch.c /resources/salix-system-files/skills/proactive/scripts/watch.c
COPY --from=bft-dashboard-builder /src/systems/apps/bridge_for_teams_web/priv/static/bft apps/bridge_for_teams_web/priv/static/bft
# Build the bridge_for_teams dashboard assets (standalone tailwind+esbuild Hex
# installers download their binaries here) into priv/static before the release,
# which bundles each app's priv/. Harmless when the subsystem isn't run.
# The Salix dashboard assets need the standalone Tailwind CLI. The `tailwind`
# Hex package otherwise downloads it from github.com; a build host can stage
# the pinned binary under systems/build-assets.
COPY systems/build-assets build-assets
RUN if [ -f build-assets/tailwindcss-linux-x64-3.4.13 ]; then \
      mkdir -p _build \
      && cp build-assets/tailwindcss-linux-x64-3.4.13 _build/tailwind-linux-x64-3.4.13 \
      && chmod +x _build/tailwind-linux-x64-3.4.13; \
    fi
RUN mix assets.setup && mix assets.deploy
RUN mix compile && mix release tilde

# ---- Stage 2: runtime ------------------------------------------------------
# MUST track the builder's Debian release. mdex_native ships a precompiled NIF
# that requires a newer glibc than bullseye provides, and OTP's crypto NIF must
# see the same OpenSSL ABI it linked against during release compilation.
FROM debian:trixie-slim AS runtime

ARG DEBIAN_MIRROR

# libssl3t64 provides libcrypto.so.3 (required by the crypto NIF 鈥?see above).
# Trixie ships OpenSSL 3.5, which gives `:crypto` ML-KEM.
# libsodium23 is the shared library behind the salix_signal_proto NIF.
# libopus0 is the shared library behind the salix_signal Opus NIF (call media)
# and the Membrane Opus NIFs; libsrtp2-1 is the one behind the ex_libsrtp NIF
# (salix_meet_native).
# spinfoam (Agent background Loops) embeds its own C compiler, so the
# runtime image carries no toolchain for it (DEPLOYMENT.md, "Background Loops").
ARG RUNTIME_APT_REFRESH=local
COPY systems/scripts/apt-install.sh /usr/local/bin/apt-install
RUN echo "${RUNTIME_APT_REFRESH}" >/dev/null \
    && chmod +x /usr/local/bin/apt-install \
    && apt-install libstdc++6 libssl3t64 libsodium23 libopus0 libsrtp2-1 openssl \
      libpcre2-8-0 ca-certificates curl ffmpeg

COPY --from=cloud-sql-proxy-builder /out/cloud-sql-proxy /usr/local/bin/cloud-sql-proxy
COPY --from=silk-decoder-builder /out/silk-v3-decoder /usr/local/bin/silk-v3-decoder

# Non-root runtime identity. Keep the UID/GID explicit because the same image is
# also used by Kubernetes sidecars whose runAsNonRoot policy cannot validate a
# named USER before the container starts.
RUN groupadd --gid 10001 tilde \
    && useradd --uid 10001 --gid 10001 --create-home --home-dir /opt/tilde tilde
WORKDIR /opt/tilde
USER 10001:10001

COPY --from=elixir-builder --chown=tilde /app/_build/prod/rel/tilde ./
COPY --chown=tilde resources/salix-system-files /etc/salix-system

ARG SALIX_APP_REVISION=unknown

ENV SALIX_APP_REVISION=${SALIX_APP_REVISION} \
    ALERT_ROUTER_PORT=4300 \
    SALIX_HTTP_PORT=4000 \
    SALIX_TRANSFER_PORT=4400 \
    BRIDGE_DASHBOARD_HTTP_PORT=4101 \
    LANG=C.UTF-8

# Alert Router ingress, Salix HTTP/SSE, Salix transfer, BridgeForTeams
# dashboard, EPMD, BEAM distribution (pin a range in your orchestrator; see
# DEPLOYMENT.md).
EXPOSE 4300 4000 4400 4101 4369 9100-9110

HEALTHCHECK --interval=15s --timeout=3s --start-period=20s \
  CMD curl -sf http://127.0.0.1:${SALIX_HTTP_PORT}/health || exit 1

# `start` runs in the foreground. This image-level healthcheck targets Salix on
# `SALIX_HTTP_PORT`; non-Salix deployments must replace it. On Salix pods, the
# deployment pre-stop hook calls bin/tilde rpc
# "SalixCluster.Drain.drain([])" before SIGTERM.
ENTRYPOINT ["bin/tilde"]
CMD ["start"]

# Production releases carry the complete Agent VMM runtime bundle. Local
# compose targets the runtime stage above so ordinary backend development does
# not build browser and agent images that it cannot consume.
FROM runtime AS release
COPY --chown=tilde systems/runtime-images/dist/manifest.json /opt/tilde/runtime-images/manifest.json
COPY --chown=tilde systems/install-artifacts/release-descriptor.json /opt/tilde/install-artifacts/release-descriptor.json
