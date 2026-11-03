#!/bin/sh
# Installs Hex and Rebar, retrying the download.
#
# `mix local.hex` fetches from builds.hex.pm through Erlang's httpc. A mirror
# CDN occasionally closes the TLS connection mid-handshake, which surfaces as
# `{:failed_connect, ... :closed}` and aborts the build. The archives it
# writes are all-or-nothing, so retrying is safe.
#
# HEX_MIRROR (optional) points Hex at a mirror root and is exported for the
# dependency fetch that follows in the same image.
set -eu

attempts=6
i=1
while [ "$i" -le "$attempts" ]; do
  if mix local.hex --force && mix local.rebar --force; then
    exit 0
  fi
  echo "mix-tools: attempt $i/$attempts failed, retrying" >&2
  i=$((i + 1))
  sleep 5
done

echo "mix-tools: giving up after $attempts attempts" >&2
exit 1