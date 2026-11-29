#!/usr/bin/env bash
# The `appimage` job of .github/workflows/linux-packages.yml (DSK-03): starts the
# AppImage twice, as a normal user on a virtual display, the way users start it
# (with --no-sandbox, like the launcher scripts/install-app.sh writes):
#   1. mounted with FUSE 2 (the window is loaded from /tmp/.mount_*), and
#   2. with --appimage-extract-and-run (no FUSE; loaded from appimage_extracted_*).
# Each start passes when the app opens its window (a DevTools "page" target for
# renderer/index.html, read through --remote-debugging-port) within the time limit.
# Prints a Markdown summary on stdout and the details on stderr; exits 1 on a failure.
#
#   bash scripts/ci/linux-appimage-check.sh <path to Nexgile-Code-<arch>.AppImage>
#
# Needs Xvfb (xvfb), FUSE 2 (libfuse2t64 on Ubuntu 24.04, for the first start) and curl.
#   APPIMAGE_CHECK_TIMEOUT   seconds to wait for the window (default 90)
set -uo pipefail

appimage="$(realpath "${1:?path to the AppImage}")"
timeout_s="${APPIMAGE_CHECK_TIMEOUT:-90}"
[ -f "$appimage" ] || { echo "No $appimage" >&2; exit 2; }
chmod +x "$appimage"

work="$(mktemp -d "${TMPDIR:-/tmp}/nexgile-appimage-check-XXXXXX")"
display=":$(( 90 + RANDOM % 9 ))"
Xvfb "$display" -screen 0 1920x1080x24 -nolisten tcp >"$work/xvfb.log" 2>&1 &
xvfb_pid=$!
app_pgid=""
cleanup() {
  [ -n "$app_pgid" ] && kill -- -"$app_pgid" 2>/dev/null
  kill "$xvfb_pid" 2>/dev/null
  rm -rf "$work"
}
trap cleanup EXIT

results=()
failed=0
# The app's process, or (once setsid has run) any process of its group, still runs
alive() { kill -0 "$1" 2>/dev/null || kill -0 -- -"$1" 2>/dev/null; }

# start <name> <expected path part> [AppImage options...]
start() {
  local name="$1" expect="$2"; shift 2
  local home="$work/home-$name" log="$work/$name.log" port="" url="" waited=0 verdict=""
  mkdir -p "$home"
  printf '\n== %s\n' "$name" >&2
  # A process group of its own, so the FUSE helper and the app's children stop with it
  HOME="$home" XDG_CONFIG_HOME="$home/.config" DISPLAY="$display" \
    setsid "$appimage" "$@" --no-sandbox --remote-debugging-port=0 >"$log" 2>&1 < /dev/null &
  app_pgid=$!
  while [ "$waited" -lt "$timeout_s" ]; do
    if ! alive "$app_pgid"; then verdict="the app exited before opening its window"; break; fi
    [ -z "$port" ] && port="$(sed -nE 's#.*DevTools listening on ws://[^:]+:([0-9]+)/.*#\1#p' "$log" | head -1)"
    if [ -n "$port" ]; then
      url="$(curl -fsS "http://127.0.0.1:$port/json/list" 2>/dev/null | tr ',' '\n' | sed -nE 's#.*"url": *"(file://[^"]*renderer/index\.html[^"]*)".*#\1#p' | head -1)"
      [ -n "$url" ] && break
    fi
    sleep 1
    waited=$((waited + 1))
  done
  if [ -z "$verdict" ] && [ -z "$url" ]; then verdict="no window after ${timeout_s}s"; fi
  if [ -z "$verdict" ] && [[ "$url" != *"$expect"* ]]; then verdict="the window was loaded from ${url%%\?*}, expected a path with $expect"; fi
  if [ -z "$verdict" ] && [ "$name" = extract-and-run ] && grep -q '/\.mount_' /proc/mounts; then verdict="a FUSE mount exists although --appimage-extract-and-run should not mount"; fi
  kill -- -"$app_pgid" 2>/dev/null
  for _ in $(seq 1 10); do alive "$app_pgid" || break; sleep 1; done
  kill -9 -- -"$app_pgid" 2>/dev/null
  app_pgid=""
  if [ -z "$verdict" ]; then
    echo "PASS: window after ${waited}s, ${url%%\?*}" >&2
    results+=("| $name | started, window after ${waited}s (loaded from \`${url%%\?*}\`) |")
  else
    failed=1
    echo "FAIL: $verdict" >&2
    echo "--- app output (last 40 lines)" >&2
    tail -40 "$log" >&2
    results+=("| $name | **failed**: $verdict |")
  fi
}

start fuse "/.mount_"
start extract-and-run "appimage_extracted_" --appimage-extract-and-run

{
  echo "### AppImage on $(. /etc/os-release && echo "${PRETTY_NAME:-$ID}") ($(uname -m))"
  echo
  echo "| Start | Result |"
  echo "|---|---|"
  echo "| File | \`$(basename "$appimage")\`, $(du -h "$appimage" | cut -f1) |"
  printf '%s\n' "${results[@]}"
  echo
}
exit "$failed"
