#!/bin/bash
# Build the macOS app (DMG + ZIP) for one architecture.
# Usage: build-dmg.sh [arm64|x64] [--release]
# Thin wrapper around scripts/build.ts; code signing and notarization come from
# environment variables (docs/release.md). Publishing is `bun run release:publish`.
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ARCH="arm64"
EXTRA=()
for arg in "$@"; do
    case "$arg" in
        arm64|x64) ARCH="$arg" ;;
        --release) EXTRA+=("--release") ;;
        -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
        *) echo "Unknown option: $arg"; exit 1 ;;
    esac
done
cd "$ROOT_DIR"
exec bun run scripts/build.ts --platform=darwin --arch="$ARCH" ${EXTRA[@]+"${EXTRA[@]}"}
