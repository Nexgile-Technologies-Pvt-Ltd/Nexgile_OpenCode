#!/usr/bin/env bash
# Builds the cloud runner image (RUN-02) from infra/Dockerfile.runner: `bun run runner:image`.
#
#   bash infra/runner/build-image.sh                          # nexgile/cloud-runner:dev for this machine's platform, loaded
#   bash infra/runner/build-image.sh --platform linux/arm64   # any further argument goes to `docker buildx build`
#   RUNNER_IMAGE=my/runner:test bash infra/runner/build-image.sh
#
# It takes the newest nxgraph first (`bun run code-graph:latest`, docs/cloud/code-graph.md "Updating the engine"), and
# sets the build arguments the labels need (GIT_SHA, the commit built, and VERSION, apps/electron's version).
# Behind a TLS-inspecting proxy, RUNNER_BUILD_CA_FILE names a PEM bundle (the public roots plus the proxy's CA)
# that the build steps trust; it is passed as a build secret, so it is in no layer. HTTPS_PROXY, HTTP_PROXY and
# NO_PROXY from the environment are passed as Docker's predefined build arguments (not kept in the image), and a
# proxy on this machine's loopback address makes the build use the host network, the only way a build step
# reaches it. PLAYWRIGHT_DOWNLOAD_HOST (a mirror of Playwright's CDN) is passed on the same way.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

image="${RUNNER_IMAGE:-nexgile/cloud-runner:dev}"
git_sha="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
if [ "$git_sha" != unknown ] && [ -n "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
  echo "note: the working tree has uncommitted changes; the image's revision label names HEAD ($git_sha)" >&2
fi
# An image that is pushed is not built with an older nxgraph; one for this machine is, with a warning.
newest=()
for arg in "$@"; do if [ "$arg" = --push ]; then newest=(--required); fi; done
bun run code-graph:latest ${newest[@]+"${newest[@]}"} >&2
version="$(sed -n 's/^  "version": "\([^"]*\)".*/\1/p' apps/electron/package.json | head -n 1)"

args=(buildx build -f infra/Dockerfile.runner -t "$image"
  --build-arg "GIT_SHA=$git_sha" --build-arg "VERSION=${version:-0.0.0-dev}")

proxy="${HTTPS_PROXY:-${https_proxy:-}}"
for name in HTTPS_PROXY HTTP_PROXY NO_PROXY https_proxy http_proxy no_proxy PLAYWRIGHT_DOWNLOAD_HOST; do
  if [ -n "${!name:-}" ]; then args+=(--build-arg "$name"); fi
done
case "$proxy" in
  *://127.*|*://localhost*|*://\[::1\]*) args+=(--network host) ;;
esac
if [ -n "${RUNNER_BUILD_CA_FILE:-}" ]; then
  if [ ! -s "$RUNNER_BUILD_CA_FILE" ]; then
    echo "RUNNER_BUILD_CA_FILE names no readable file" >&2
    exit 1
  fi
  args+=(--secret "id=extra_ca,src=$RUNNER_BUILD_CA_FILE")
fi

# --load unless the caller asked for something else (several platforms cannot be loaded into the local store).
load=1
for arg in "$@"; do
  case "$arg" in --push|--output*|-o|--load) load=0 ;; esac
  case "$arg" in --platform=*,*) load=0 ;; esac
done
prev=""
for arg in "$@"; do
  if [ "$prev" = "--platform" ] && [[ "$arg" == *,* ]]; then load=0; fi
  prev="$arg"
done
if [ "$load" = 1 ]; then args+=(--load); fi

echo "building $image (revision $git_sha, version ${version:-0.0.0-dev})" >&2
exec docker "${args[@]}" "$@" .
