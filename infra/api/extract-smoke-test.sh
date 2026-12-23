#!/usr/bin/env bash
# The extract service's image reads old Office files (DRD-11): the image's own Bun runs
# apps/platform-api/src/knowledge/__tests__/old-office.test.ts with the image's own LibreOffice, as the image's own user
# and without a network. Each old file gives the text of the file it was made from, a file that hangs is stopped, no macro
# runs, and a linked picture is not asked for: the test listens for that itself, and first sees that a LibreOffice without
# the service's settings does ask (NEXGILE_OFFICE_IMAGE=1).
#
#   bash infra/api/extract-smoke-test.sh               tests nexgile/knowledge-extract:dev
#   NEXGILE_IMAGE_EXTRACT=<image> bash infra/api/extract-smoke-test.sh
#
# Needs Docker. The image has no tests in it (.dockerignore), so their folder is mounted, to be read only.
set -euo pipefail

IMAGE="${NEXGILE_IMAGE_EXTRACT:-nexgile/knowledge-extract:dev}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TESTS=apps/platform-api/src/knowledge/__tests__

echo "== image $IMAGE"
docker image inspect "$IMAGE" >/dev/null 2>&1 || {
  echo "error: $IMAGE is not in the local image store (build it: docker build -f infra/Dockerfile.api --build-arg OFFICE=libreoffice -t $IMAGE .)" >&2
  exit 1
}

echo "== old Office files, without a network"
docker run --rm --network none -e NEXGILE_OFFICE_IMAGE=1 -e NODE_ENV=test -v "$ROOT/$TESTS:/app/$TESTS:ro" "$IMAGE" \
  bun test ./src/knowledge/__tests__/old-office.test.ts --timeout 120000
