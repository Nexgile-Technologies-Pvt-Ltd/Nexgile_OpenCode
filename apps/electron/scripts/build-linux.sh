#!/bin/bash
# Build the Linux AppImage for one architecture.
# Usage: build-linux.sh [x64|arm64] [--release]
# Thin wrapper around scripts/build.ts (docs/release.md). Publishing is `bun run release:publish`.
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
ARCH="x64"
EXTRA=()
for arg in "$@"; do
    case "$arg" in
        x64|arm64) ARCH="$arg" ;;
        --release) EXTRA+=("--release") ;;
        -h|--help) sed -n '2,4p' "$0"; exit 0 ;;
        *) echo "Unknown option: $arg"; exit 1 ;;
    esac
done
cd "$ROOT_DIR"
exec bun run scripts/build.ts --platform=linux --arch="$ARCH" ${EXTRA[@]+"${EXTRA[@]}"}
