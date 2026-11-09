#!/usr/bin/env bash
set -Eeuo pipefail

dev_user=vscode
dev_uid="$(id -u "${dev_user}")"
dev_gid="$(id -g "${dev_user}")"
owner_marker=/var/lib/tilde-dev/.owner
owner="${dev_uid}:${dev_gid}"

install -d -m 0755 /var/lib/tilde-dev
install -d -m 0755 \
  /var/lib/tilde-dev/cargo-home \
  /var/lib/tilde-dev/cargo-target \
  /var/lib/tilde-dev/native-cache \
  /var/lib/tilde-dev/tool-cache \
  /workspace/Tilde/systems/apps/salix_agent/priv/native \
  /workspace/Tilde/systems/native/verified_kernel/.lake \
  /workspace/Tilde/systems/native/verified_kernel/.native \
  /workspace/Tilde/systems/native/verified_kernel/priv

generated_paths=(
  /workspace/Tilde/systems/native/verified_kernel/.lake
  /workspace/Tilde/systems/native/verified_kernel/.native
  /workspace/Tilde/systems/native/verified_kernel/priv
)

if [[ ! -f "${owner_marker}" ]] || [[ "$(<"${owner_marker}")" != "${owner}" ]]; then
  chown -R "${owner}" /var/lib/tilde-dev "${generated_paths[@]}"
  find /workspace/Tilde/systems/apps/salix_agent/priv -mindepth 1 -maxdepth 1 \
    ! -name model_catalog.json ! -name dynamic_ui -exec chown -R "${owner}" {} +
  printf '%s\n' "${owner}" >"${owner_marker}"
else
  chown "${owner}" /var/lib/tilde-dev "${generated_paths[@]}"
fi
chown "${owner}" /workspace/Tilde/systems/apps/salix_agent/priv

exec gosu "${dev_user}" "$@"
