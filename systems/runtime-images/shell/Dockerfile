ARG GO_IMAGE=golang:1.26.10-bookworm
ARG SHELL_IMAGE=alpine:3.23.5
FROM ${GO_IMAGE} AS builder

WORKDIR /src
COPY systems/runtime-images/go.mod ./go.mod
COPY systems/runtime-images/cmd/tilde-shell-runtime ./cmd/tilde-shell-runtime
RUN CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -ldflags='-s -w' -o /out/tilde-shell-runtime ./cmd/tilde-shell-runtime

FROM ${SHELL_IMAGE}

# Alpine keeps no package snapshots: a new packageSnapshot in
# runtime-dependencies.lock.json rebuilds this layer with the current packages.
ARG PACKAGE_SNAPSHOT
RUN echo "packages as of ${PACKAGE_SNAPSHOT}" \
    && apk upgrade --no-cache \
    && apk add --no-cache \
      'libcrypto3>=3.5.8-r0' \
      'libssl3>=3.5.8-r0' \
      'musl>=1.2.5-r24' \
    && addgroup -g 10001 runtime \
    && adduser -D -u 10001 -G runtime -h /workspace runtime
COPY --from=builder /out/tilde-shell-runtime /usr/local/bin/tilde-shell-runtime

WORKDIR /workspace
USER 10001:10001
ENTRYPOINT ["/usr/local/bin/tilde-shell-runtime"]
