#!/usr/bin/env bash
# The signing and copying tools of the deploy jobs (OPS-03, docs/cloud/deploy.md): cosign (keyless signing, SBOM
# attestations, verification) and oras (the promotion's copy of an image with its referrers). Each is built from its
# Go module at the version pinned here, so no release binary is downloaded unchecked: Go checks every module it
# fetches against the checksum database (sum.golang.org), and a module changed under the same version is refused.
#
#   bash scripts/deploy/install-tools.sh [<bin folder>]      (default ~/.local/bin; CI adds it to $GITHUB_PATH)
#
# cosign v3 needs Go 1.27: an older Go fetches that toolchain itself (GOTOOLCHAIN=auto, its default).
set -euo pipefail

COSIGN_MODULE="github.com/sigstore/cosign/v3/cmd/cosign"
COSIGN_VERSION="v3.1.6"
ORAS_MODULE="oras.land/oras/cmd/oras"
ORAS_VERSION="v1.3.0"

bin="${1:-$HOME/.local/bin}"
if [ "${GOFLAGS:-}" != "" ] || [ "${GONOSUMDB:-}${GONOSUMCHECK:-}${GOINSECURE:-}" != "" ] || [ "${GOSUMDB:-}" = "off" ]; then
  echo "install-tools.sh: refusing to install with GOFLAGS, GONOSUMDB, GONOSUMCHECK, GOINSECURE or GOSUMDB=off set (the checksum database must check the modules)" >&2
  exit 1
fi
mkdir -p "$bin"
GOBIN="$bin" go install "${COSIGN_MODULE}@${COSIGN_VERSION}"
GOBIN="$bin" go install "${ORAS_MODULE}@${ORAS_VERSION}"
"$bin/cosign" version 2>/dev/null | grep -E '^GitVersion:'
"$bin/oras" version | head -n 1
if [ -n "${GITHUB_PATH:-}" ]; then echo "$bin" >> "$GITHUB_PATH"; fi
