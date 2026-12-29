#!/usr/bin/env bash
# The extract service's image reads old Office files (DRD-11): the image's own Bun runs
# apps/platform-api/src/knowledge/__tests__/old-office.test.ts with the image's own LibreOffice, as the image's own user
# and without a network. Each old file gives the text of the file it was made from, a file that hangs is stopped, no macro
# runs, and a linked picture is not asked for: the test listens for that itself, and first sees that a LibreOffice without
# the service's settings does ask (NEXGILE_OFFICE_IMAGE=1).
#
# And it writes recordings down (DRD-14): the speech models in the image, without a network either, give back what two
# made-up voices say in recordings/__tests__/fixtures/meeting.mp3 and who says it (NEXGILE_SPEECH_IMAGE=1).
#
#   bash infra/api/extract-smoke-test.sh               tests nexgile/knowledge-extract:dev
#   NEXGILE_IMAGE_EXTRACT=<image> bash infra/api/extract-smoke-test.sh
#
# Needs Docker. The image has no tests in it (.dockerignore), so their folder and the one of the files they read are mounted,
# to be read only.
set -euo pipefail

IMAGE="${NEXGILE_IMAGE_EXTRACT:-nexgile/knowledge-extract:dev}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TESTS=apps/platform-api/src/knowledge/__tests__
FILES=packages/file-readers/src/__tests__/fixtures

echo "== image $IMAGE"
docker image inspect "$IMAGE" >/dev/null 2>&1 || {
  echo "error: $IMAGE is not in the local image store (build it: docker build -f infra/Dockerfile.api --build-arg OFFICE=libreoffice --build-arg SPEECH=parakeet -t $IMAGE .)" >&2
  exit 1
}

echo "== old Office files, without a network"
docker run --rm --network none -e NEXGILE_OFFICE_IMAGE=1 -e NODE_ENV=test -v "$ROOT/$TESTS:/app/$TESTS:ro" -v "$ROOT/$FILES:/app/$FILES:ro" "$IMAGE" \
  bun test ./src/knowledge/__tests__/old-office.test.ts --timeout 120000

SPEECH=apps/platform-api/src/knowledge/recordings/__tests__
echo "== a recording of two people, without a network"
docker run --rm --network none -e NEXGILE_SPEECH_IMAGE=1 -e KNOWLEDGE_SPEECH_MODEL_DIR=/app/models/speech -e NODE_ENV=test -v "$ROOT/$SPEECH:/app/$SPEECH:ro" "$IMAGE" \
  bun test ./src/knowledge/recordings/__tests__/speech-models.test.ts
