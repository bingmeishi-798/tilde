#!/bin/sh
# Materializes the pinned CLIProxyAPI fork at .upstream that go.mod replaces
# github.com/router-for-me/CLIProxyAPI/v8 with.
#
# The upstream is a Git-only distribution: nothing is published to a module
# proxy, so the fork has to be checked out here before `go build` can resolve
# the replace directive. Three sources are honored, in order:
#
#   .upstream already exists   keep it (the developer's own working copy)
#   upstream/*.tar.gz          unpack the vendored archive (offline and Docker)
#   GitHub                     fetch the pinned commit (fresh checkout)
#
# The last path needs a Git transport to github.com:443. Hosts that cannot
# reach it, including the image build, use the vendored archive instead.
set -eu

cd "$(dirname "$0")"

commit=d33f63f8e3d98428440ebca5a5b6a981a61ff71e
archive=$(ls upstream/*.tar.gz 2>/dev/null | head -n 1 || true)

if [ -e .upstream ]; then
  echo 'The local fork already exists at .upstream. Existing changes were preserved.'
  exit 0
fi

if [ -n "$archive" ]; then
  # The archive holds `.upstream/` at its root, already at the pinned commit.
  # `git init` gives the tree its own repository so `git apply` resolves paths
  # against it; without one, git walks up to the enclosing Comma checkout above
  # this directory and applies the patch there instead.
  tar -xzf "$archive"
  git init -q .upstream
  git -C .upstream apply ../patches/embedded-sdk.patch
  exit 0
fi

# Only the pinned commit: a full clone moves the whole history, which a slow
# link drops partway through.
git init -q .upstream
git -C .upstream remote add origin https://github.com/router-for-me/CLIProxyAPI.git
git -C .upstream fetch --depth 1 origin "$commit"
git -C .upstream switch --detach FETCH_HEAD
git -C .upstream switch -c codex/salix-embedded-runtime
git -C .upstream apply ../patches/embedded-sdk.patch