#!/usr/bin/env bash
# The platform-api image starts and serves (OPS-03 step 2, the `images` job of cloud-ci.yml):
#   1. a PostgreSQL 16 container (the image infra/compose.yaml pins) with a password made for this run only;
#   2. the migrations as a one-off task of the image, from its WORKDIR apps/platform-api, as deploys run them;
#   3. the service (development settings and a throwaway master key): healthy within 60 s by its own HEALTHCHECK,
#      GET /healthz answers 200, and it runs as a non-root uid;
#   4. it reads the text of a scanned page (DRD-5): the engine, its languages and the PDF reader are in the image.
#   5. the model of Knowledge's search by meaning (LNG-1.2) gives a vector, as that uid and without a network: no text leaves the machine for it.
#   6. further down: a package of Studio and uploaded data in processes of their own, and the closed process of questions over several sources (ACR-2).
#
#   bash infra/api/smoke-test.sh                       tests nexgile/platform-api:dev
#   NEXGILE_IMAGE_API=<image> bash infra/api/smoke-test.sh
#
# Needs Docker and openssl. Everything it starts is removed when it ends, also on failure.
set -euo pipefail

IMAGE="${NEXGILE_IMAGE_API:-nexgile/platform-api:dev}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PG_IMAGE="$(sed -n 's/^ *image: *\(pgvector\/pgvector:[0-9.]*-pg16[a-z-]*@sha256:[0-9a-f]\{64\}\).*/\1/p' "$ROOT/infra/compose.yaml" | head -n 1)"
if [ -z "$PG_IMAGE" ]; then
  echo "error: infra/compose.yaml names no pgvector/pgvector:<version>-pg16@sha256:<digest> image" >&2
  exit 1
fi

RUN="nexgile-api-smoke-$$"
NET="$RUN"
PG="$RUN-pg"
API="$RUN-api"
cleanup() {
  docker rm -f "$API" "$PG" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "error: $1" >&2
  if docker container inspect "$API" >/dev/null 2>&1; then
    echo "--- last 40 lines of the service's log" >&2
    docker logs --tail 40 "$API" 2>&1 | cut -c1-400 >&2 || true
  fi
  exit 1
}

PASSWORD="$(openssl rand -hex 16)"
URL="postgres://nexgile:${PASSWORD}@${PG}:5432/nexgile"

echo "== image $IMAGE"
docker image inspect "$IMAGE" >/dev/null 2>&1 || fail "$IMAGE is not in the local image store (build it: docker build -f infra/Dockerfile.api -t $IMAGE .)"

echo "== PostgreSQL ($PG_IMAGE)"
docker network create "$NET" >/dev/null
docker run -d --name "$PG" --network "$NET" -e POSTGRES_USER=nexgile -e POSTGRES_PASSWORD="$PASSWORD" -e POSTGRES_DB=nexgile "$PG_IMAGE" >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$PG" pg_isready -U nexgile -d nexgile >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$PG" pg_isready -U nexgile -d nexgile >/dev/null 2>&1 || fail "PostgreSQL did not become ready in 60 s"

echo "== migrations: a one-off task from the image's WORKDIR (bun ../../packages/db/src/migrate.ts up)"
docker run --rm --network "$NET" -e DATABASE_URL="$URL" -e NEXGILE_ENV=test "$IMAGE" bun ../../packages/db/src/migrate.ts up --text \
  || fail "the migration task failed"

echo "== the service"
# OBJECT_STORAGE_DRIVER=memory: no S3 service here, and startup stops when a bucket does not answer (PLT-17).
docker run -d --name "$API" --network "$NET" -e DATABASE_URL="$URL" -e NEXGILE_ENV=development \
  -e PLATFORM_MASTER_KEY="$(openssl rand -base64 32)" -e OBJECT_STORAGE_DRIVER=memory "$IMAGE" >/dev/null
status=""
for second in $(seq 1 60); do
  status="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$API")"
  case "$status" in
    "running healthy") echo "healthy after ${second} s"; break ;;
    exited*|dead*) fail "the service stopped ($status)" ;;
  esac
  sleep 1
done
[ "$status" = "running healthy" ] || fail "the service was not healthy within 60 s ($status)"

uid="$(docker exec "$API" id -u)"
[ "$uid" != "0" ] || fail "the service runs as root"
echo "runs as uid $uid"

body="$(docker exec "$API" bun -e "const r = await fetch('http://127.0.0.1:' + (process.env.PLATFORM_PORT || '8080') + '/healthz'); console.log(r.status, await r.text())")"
case "$body" in
  "200 "*) echo "GET /healthz: $body" ;;
  *) fail "GET /healthz answered: $body" ;;
esac

# The release the image was built from is the version the service reports (NEXGILE_VERSION from GIT_SHA).
revision="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$IMAGE")"
case "$body" in
  *"\"version\":\"$revision\""*) echo "reports version $revision (the image's revision label)" ;;
  *) fail "/healthz does not report the image's revision $revision as its version" ;;
esac

echo "== a scanned page, without a network"
scan="$ROOT/packages/file-readers/src/__tests__/fixtures/scans/rotated-en.pdf"
read_page="$(docker run --rm -i --network none "$IMAGE" bun src/knowledge/recognise/worker.ts application/pdf '{"pages":[1],"languages":["eng","deu"],"languageDir":null}' < "$scan")" \
  || fail "the image cannot read a scanned page"
case "$read_page" in
  *"Fire safety inspection"*) echo "read: $(printf '%s' "$read_page" | cut -c1-60)..." ;;
  *) fail "the scanned page was read as: $(printf '%s' "$read_page" | cut -c1-200)" ;;
esac

echo "== the vector of a question, without a network"
vector="$(printf '{"id":1,"text":"How much is paid back?"}\n' | docker run --rm -i --network none "$IMAGE" sh -c 'bun ../../packages/text-vectors/src/worker.ts "$KNOWLEDGE_EMBED_MODEL_DIR" 1' | tail -n 1)" \
  || fail "the embedding model did not answer"
case "$vector" in
  '{"id":1,"vector":"'*) echo "the embedding model gives a vector" ;;
  *) fail "the embedding model gave no vector: $(printf '%s' "$vector" | cut -c1-200)" ;;
esac

echo "== a package of Studio, in a process of its own"
package="$(docker run --rm --network none "$IMAGE" bun -e '
  const child = Bun.spawn(["bun", "src/studio/reading/child.ts"], { env: { PATH: process.env.PATH }, serialization: "advanced", ipc(answer) { console.log(JSON.stringify(answer)); child.kill() } })
  child.send({ id: 1, of: "releases", task: "look", files: [["agent-package.yaml", "name: a\n"]], digest: "0", report: null, locked: [], now: 0 })
  await child.exited' | tail -n 1)" \
  || fail "the process for packages did not answer"
case "$package" in
  '{"id":1,"ok":true,'*'"errors":'*) echo "the process checks a package" ;;
  *) fail "the process for packages answered: $(printf '%s' "$package" | cut -c1-200)" ;;
esac

echo "== uploaded test data, in a process of its own"
uploaded="$(docker run --rm --network none "$IMAGE" bun -e '
  const child = Bun.spawn(["bun", "src/testing/test-data/child.ts"], { env: { PATH: process.env.PATH }, serialization: "advanced", ipc(answer) { console.log(JSON.stringify(answer)); child.kill() } })
  child.send({ id: 1, task: "look", files: [{ name: "customers", hasHeadings: true, bytes: new TextEncoder().encode("id,email\n1,a@example.org\n2,b@example.org\n") }] })
  await child.exited' | tail -n 1)" \
  || fail "the process for test data did not answer"
case "$uploaded" in
  *'"ok":true'*'"kind":"email"'*) echo "the process reads the columns of a table" ;;
  *) fail "the process for test data answered: $(printf '%s' "$uploaded" | cut -c1-200)" ;;
esac

echo "== the closed process that puts the parts of several sources together, without a network and with nothing to write on"
together="$(docker run --rm --network none --read-only "$IMAGE" bun -e '
  const { askClosed } = await import("@nexgile/data-across/join")
  const part = { name: "part", columns: [{ name: "worth", type: "number" }], rows: [[["0.1"], ["0.2"]]] }
  console.log(JSON.stringify(await askClosed({ tables: [part], statements: [{ sql: "select sum(worth) from part", limit: 1 }] })))
  process.exit(0)' | tail -n 1)" \
  || fail "the closed process did not answer"
case "$together" in
  '{"ok":true,'*'"rows":[["0.3"]]'*) echo "it adds 0.1 and 0.2: 0.3" ;;
  *) fail "the closed process answered: $(printf '%s' "$together" | cut -c1-300)" ;;
esac

echo "platform-api image smoke test passed"
