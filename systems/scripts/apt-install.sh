#!/bin/sh
# Installs Debian packages so that one flaky mirror response does not abort a
# multi-hour image build.
#
# apt-get retries a failed request (Acquire::Retries), but it gives up on the
# whole install when a package still fails, and the downloaded .debs are then
# discarded with the layer. Retrying the install resumes from the archives apt
# already verified, so a 502 on the last package costs one attempt rather than
# the entire download.
#
# Usage: apt-install.sh PACKAGE...
# Honors DEBIAN_MIRROR (a mirror root such as http://mirrors.tuna.tsinghua.edu.cn)
# by rewriting the deb822 sources first. Empty leaves the image defaults.
set -eu

attempts=5

if [ -n "${DEBIAN_MIRROR:-}" ] && [ -f /etc/apt/sources.list.d/debian.sources ]; then
  sed -i "s|http://deb.debian.org|${DEBIAN_MIRROR}|g" /etc/apt/sources.list.d/debian.sources
fi

apt_options="-o Acquire::Retries=8 -o Acquire::http::Timeout=60"

i=1
while [ "$i" -le "$attempts" ]; do
  # `update` only needs to succeed once; a later run may legitimately fail on a
  # mirror hiccup while the lists fetched on the first run are still valid.
  if [ "$i" -eq 1 ]; then
    apt-get $apt_options update -y || true
  fi
  if apt-get $apt_options install -y --no-install-recommends "$@"; then
    rm -rf /var/lib/apt/lists/*
    exit 0
  fi
  echo "apt-install: attempt $i/$attempts failed, retrying" >&2
  i=$((i + 1))
  sleep 5
done

echo "apt-install: giving up after $attempts attempts" >&2
exit 1