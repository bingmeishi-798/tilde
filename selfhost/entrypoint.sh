#!/bin/sh
set -eu
export RELEASE_COOKIE="$(cat /config/release-cookie)"
case "$TILDE_PUBLIC_URL" in
  http://localhost|http://localhost:*|http://127.0.0.1|http://127.0.0.1:*) export TILDE_SESSION_COOKIE_SECURE=false ;;
  *) export TILDE_SESSION_COOKIE_SECURE=true ;;
esac
exec bin/tilde "$@"
