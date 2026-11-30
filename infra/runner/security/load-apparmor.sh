#!/usr/bin/env bash
# Loads (or with --remove, unloads) the runner's AppArmor profile "nexgile-runner" (RUN-09).
#
#   sudo infra/runner/security/load-apparmor.sh             # load or replace it
#   sudo infra/runner/security/load-apparmor.sh --require   # the same, but exit 1 when AppArmor is off
#   sudo infra/runner/security/load-apparmor.sh --remove    # unload it
#
# apparmor-runner is written for AppArmor 4 (abi/4.0, Ubuntu 24.04 and later), whose "userns," rule lets
# bubblewrap create a user namespace where the host restricts them. AppArmor 3 (Debian 12) has neither
# that rule nor the restriction, so the profile is loaded there as abi/3.0 without "userns,".
#
# Without AppArmor (some kernels, WSL, Docker Desktop's VM) Docker ignores --security-opt apparmor=...
# and starts the container anyway; the profile marks such hosts as development-only (README "Hosts").
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
profile="$here/apparmor-runner"
mode="load"
case "${1:-}" in
  --remove) mode="remove" ;;
  --require) mode="require" ;;
  "") ;;
  *) echo "usage: $0 [--require|--remove]" >&2; exit 2 ;;
esac

enabled="$(cat /sys/module/apparmor/parameters/enabled 2> /dev/null || true)"
if [ "$enabled" != "Y" ]; then
  echo "AppArmor is not enabled on this host; Docker will start runners without nexgile-runner."
  [ "$mode" = "require" ] && exit 1
  exit 0
fi
if ! command -v apparmor_parser > /dev/null; then
  echo "apparmor_parser is missing (install the apparmor package)." >&2
  exit 1
fi

if [ "$mode" = "remove" ]; then
  apparmor_parser -R "$profile" 2> /dev/null || echo "nexgile-runner was not loaded."
  exit 0
fi

version="$(apparmor_parser --version | sed -n 's/^AppArmor parser version \([0-9]*\).*/\1/p' | head -n 1)"
source_file="$profile"
if [ "${version:-0}" -lt 4 ] || [ ! -e /etc/apparmor.d/abi/4.0 ]; then
  source_file="$(mktemp)"
  trap 'rm -f "$source_file"' EXIT
  sed -e '/^  userns,$/d' -e 's|^abi <abi/4.0>,|abi <abi/3.0>,|' "$profile" > "$source_file"
  echo "AppArmor ${version:-?}: loading nexgile-runner as abi/3.0 without the userns rule."
fi

apparmor_parser -r -W "$source_file"
if grep -q '^nexgile-runner (enforce)$' /sys/kernel/security/apparmor/profiles 2> /dev/null; then
  echo "nexgile-runner is loaded (enforce)."
else
  echo "nexgile-runner did not appear in /sys/kernel/security/apparmor/profiles." >&2
  exit 1
fi
