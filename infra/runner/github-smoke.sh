#!/usr/bin/env bash
# RUN-03's smoke test against GitHub: the runner image with a real installation token.
#
#   GITHUB_TEST_APP_ID=... GITHUB_TEST_APP_PRIVATE_KEY_FILE=... GITHUB_TEST_INSTALLATION_ID=... \
#   GITHUB_TEST_REPO=owner/repo GITHUB_TEST_UNCONNECTED_REPO=owner/other bash infra/runner/github-smoke.sh
#
# It starts RUN-01's fake platform (apps/cloud-runner/scripts/dev-platform.ts serve), whose `git-credentials`
# mints a real installation token from the test App's private key for GITHUB_TEST_REPO, then the RUN-02 image in
# platform mode as a cloud workspace would (read-only root, uid 10001, a volume on /data, tmpfs on /tmp and
# /run/nexgile). Inside the container, as the runner's user: the repository is cloned into
# /data/workspace/<owner>/<repo> with a clean .git/config, a branch is pushed, `gh pr create` and `gh pr view`
# work and the pull request's author is the App's bot, a clone of GITHUB_TEST_UNCONNECTED_REPO fails with the
# runner's message, the command environment holds no token, and `grep -r "ghs_\|x-access-token" /data` finds
# nothing. Then it closes the pull request and deletes the branch. One PASS or FAIL line per check; exit 1 on any
# FAIL. It never prints a token or a key.
#
# Without the secrets it prints "skipped: <the first missing variable> is not set" and exits 0, so CI without them
# stays green and the skip is visible.
#
# Optional environment:
#   RUNNER_IMAGE                image to test (default: build nexgile/cloud-runner:dev with build-image.sh)
#   GITHUB_TEST_API_URL, GITHUB_TEST_WEB_URL   default https://api.github.com and https://github.com. OPS-01's fake
#                               GitHub (http://127.0.0.1:4110, `bun run cloud:dev --only=fake-github`) tries the
#                               script without a test App: its App is 100001, installation 1001, key
#                               infra/.data/fake-github/app-key.pem, repositories acme-dev/hello-world and
#                               acme-sandbox/sandbox (not in installation 1001)
#   GITHUB_TEST_DEV_GH_HOST, GITHUB_TEST_DEV_GH_CA_FILE   with the fake only: its HTTPS listener for gh
#                               (localhost:4112, infra/.data/fake-github/tls/cert.pem)
#   GITHUB_SMOKE_RPC_PORT, GITHUB_SMOKE_HEALTH_PORT   the runner's ports on the host network (default 9110, 9111)
#   RUNNER_SMOKE_DOCKER_ARGS    more `docker run` arguments (for example a proxy and its CA)
#   GITHUB_SMOKE_BRIDGE_HOST    with a fake GitHub on this host: the address of Docker's bridge on it (default: the
#                               bridge network's gateway, often 172.17.0.1)
#
# A fake GitHub on this host (a loopback GITHUB_TEST_WEB_URL): since RUN-21 the runner's own Git runs in RUN-16's
# sandbox, whose network is its own, so the container's 127.0.0.1 is out of its reach (as the runner's other loopback
# listeners must be). The runner then reaches the fake as a provider-mode runner of the local stack does: the clone URL
# names host.docker.internal, the dev relay (infra/dev/relay.ts) forwards the bridge address to the fake, and the
# workspace's egress limit names that host.
set -uo pipefail

for name in GITHUB_TEST_APP_ID GITHUB_TEST_APP_PRIVATE_KEY_FILE GITHUB_TEST_INSTALLATION_ID GITHUB_TEST_REPO GITHUB_TEST_UNCONNECTED_REPO; do
  if [ -z "${!name:-}" ]; then
    echo "skipped: $name is not set"
    exit 0
  fi
done

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

passes=0
failures=0
pass() { echo "PASS $*"; passes=$((passes + 1)); }
fail() { echo "FAIL $*"; failures=$((failures + 1)); }

repo="$GITHUB_TEST_REPO"
other="$GITHUB_TEST_UNCONNECTED_REPO"
api="${GITHUB_TEST_API_URL:-https://api.github.com}"
web="${GITHUB_TEST_WEB_URL:-https://github.com}"
key_file="$(cd "$(dirname "$GITHUB_TEST_APP_PRIVATE_KEY_FILE")" && pwd)/$(basename "$GITHUB_TEST_APP_PRIVATE_KEY_FILE")"
for value in "$repo" "$other"; do
  if ! [[ "$value" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then echo "FAIL GITHUB_TEST_REPO and GITHUB_TEST_UNCONNECTED_REPO must be owner/repo"; exit 1; fi
done
if [ ! -r "$key_file" ]; then echo "FAIL GITHUB_TEST_APP_PRIVATE_KEY_FILE cannot be read"; exit 1; fi

# 1. The image.
if [ -n "${RUNNER_IMAGE:-}" ]; then
  image="$RUNNER_IMAGE"
  if ! docker image inspect "$image" > /dev/null 2>&1; then echo "FAIL image $image is not in the local image store"; exit 1; fi
else
  image="nexgile/cloud-runner:dev"
  if ! RUNNER_IMAGE="$image" bash infra/runner/build-image.sh; then echo "FAIL the image did not build"; exit 1; fi
fi
echo "testing $image against $web ($repo; not connected: $other)"

run_id="nexgile-github-smoke-$$"
work="/tmp/nexgile-github-smoke-$$"
volume="$run_id-data"
branch="smoke/run-03-$(date -u +%Y%m%d%H%M%S)-$$"
rpc_port="${GITHUB_SMOKE_RPC_PORT:-9110}"
health_port="${GITHUB_SMOKE_HEALTH_PORT:-9111}"
mkdir -p "$work/platform" "$work/cred"
chmod 0777 "$work/cred"
relay_pid=""
# shellcheck disable=SC2206 # word splitting is the point: a list of docker run arguments
extra_args=(${RUNNER_SMOKE_DOCKER_ARGS:-})
platform_pid=""
pr_url=""

cleanup() {
  if [ -n "$pr_url" ]; then
    docker exec -w "/data/workspace/$repo" "$run_id" gh pr close "$pr_url" --delete-branch > /dev/null 2>&1 \
      || docker exec -w "/data/workspace/$repo" "$run_id" git push -q origin --delete "$branch" > /dev/null 2>&1 || true
  fi
  docker rm -f "$run_id" > /dev/null 2>&1 || true
  docker volume rm -f "$volume" > /dev/null 2>&1 || true
  if [ -n "$platform_pid" ]; then kill "$platform_pid" 2> /dev/null || true; fi
  if [ -n "$relay_pid" ]; then kill "$relay_pid" 2> /dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

# 2. The App's slug and its bot's user id (for the commit identity), from GitHub with an App JWT.
identity="$(GITHUB_TEST_API="$api" GITHUB_TEST_WEB="$web" bun -e '
  const { signAppJwt } = await import("./apps/cloud-runner/src/__tests__/helpers/fake-platform.ts")
  const pem = await Bun.file(process.env.GITHUB_TEST_APP_PRIVATE_KEY_FILE).text()
  const api = process.env.GITHUB_TEST_API.replace(/\/+$/, "")
  const app = await fetch(`${api}/app`, { headers: { authorization: `Bearer ${signAppJwt(pem, process.env.GITHUB_TEST_APP_ID)}`, accept: "application/vnd.github+json" } })
  if (!app.ok) { console.error(`GET /app answered ${app.status}`); process.exit(1) }
  const slug = (await app.json()).slug
  const bot = await fetch(`${api}/users/${encodeURIComponent(`${slug}[bot]`)}`, { headers: { accept: "application/vnd.github+json" } })
  const id = bot.ok ? (await bot.json()).id : ""
  console.log(`${slug} ${id}`)
')" || { echo "FAIL the test App could not be read with its key (GET /app)"; exit 1; }
app_slug="${identity%% *}"
bot_id="${identity#* }"
bot_login="$app_slug[bot]"
pass "the test App is $app_slug (bot user ${bot_id:-unknown})"

# 3. A fake GitHub on this host: the runner's Git reaches it through the dev relay on Docker's bridge (see above).
runner_web="$web"
local_args=()
web_host="$(sed -E 's#^[a-z]+://([^/:]+).*#\1#' <<< "$web")"
if [[ "$web_host" =~ ^(127\.[0-9.]+|localhost|\[::1\])$ ]]; then
  web_port="$(sed -nE 's#^[a-z]+://[^/]+:([0-9]+).*#\1#p' <<< "$web")"
  if [ -z "$web_port" ]; then echo "FAIL a fake GitHub on this host needs a port in GITHUB_TEST_WEB_URL ($web)"; exit 1; fi
  bridge="${GITHUB_SMOKE_BRIDGE_HOST:-$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}' 2> /dev/null)}"
  if [ -z "$bridge" ]; then echo "FAIL no address for Docker's bridge network (set GITHUB_SMOKE_BRIDGE_HOST)"; exit 1; fi
  NEXGILE_ENV=development bun infra/dev/relay.ts --host "$bridge" --ports "$web_port" > "$work/relay.log" 2>&1 &
  relay_pid=$!
  for _ in $(seq 1 50); do grep -q . "$work/relay.log" && break; sleep 0.1; done
  if ! kill -0 "$relay_pid" 2> /dev/null; then echo "FAIL the dev relay did not start on $bridge:"; tail -n 5 "$work/relay.log"; exit 1; fi
  runner_web="$(sed -E "s#^([a-z]+://)[^/:]+#\1host.docker.internal#" <<< "$web")"
  local_args=(--add-host=host.docker.internal:host-gateway -e "NEXGILE_EGRESS_ALLOWED_DOMAINS=github.com,api.github.com,host.docker.internal:$web_port")
  echo "the runner reaches the fake GitHub at $runner_web (relay on $bridge:$web_port)"
fi

# 4. The fake platform: register lists the repository under /data/workspace, git-credentials mints from the App.
bun run apps/cloud-runner/scripts/dev-platform.ts serve --dir "$work/platform" --port 0 \
  --github "$api" --github-web "$runner_web" --repos "$repo" --mount-root /data/workspace \
  --github-key "$key_file" --app-id "$GITHUB_TEST_APP_ID" --app-slug "$app_slug" ${bot_id:+--bot-user-id "$bot_id"} \
  --installation "$GITHUB_TEST_INSTALLATION_ID" > "$work/platform.log" 2>&1 &
platform_pid=$!
for _ in $(seq 1 100); do [ -s "$work/platform/runner.env" ] && break; sleep 0.1; done
if [ ! -s "$work/platform/runner.env" ]; then echo "FAIL the fake platform did not start:"; tail -n 20 "$work/platform.log"; exit 1; fi
env_args=()
while IFS='=' read -r name value; do
  [ -n "$name" ] || continue
  if [ "$name" = NEXGILE_RUNNER_CREDENTIAL_FILE ]; then
    cp "$value" "$work/cred/runner-credential"
    chmod 0644 "$work/cred/runner-credential"
    value=/run/nexgile-cred/runner-credential
  fi
  env_args+=(-e "$name=$value")
done < "$work/platform/runner.env"
dev_args=()
if [ -n "${GITHUB_TEST_DEV_GH_HOST:-}" ]; then
  dev_args+=(-e "NEXGILE_DEV_GH_HOST=$GITHUB_TEST_DEV_GH_HOST")
  if [ -n "${GITHUB_TEST_DEV_GH_CA_FILE:-}" ]; then
    # docker run -v needs an absolute path (a relative one is read as a volume name and refused)
    if [ ! -r "$GITHUB_TEST_DEV_GH_CA_FILE" ]; then echo "FAIL GITHUB_TEST_DEV_GH_CA_FILE cannot be read"; exit 1; fi
    dev_ca="$(cd "$(dirname "$GITHUB_TEST_DEV_GH_CA_FILE")" && pwd)/$(basename "$GITHUB_TEST_DEV_GH_CA_FILE")"
    dev_args+=(-v "$dev_ca:/etc/nexgile-dev/fake-github-ca.pem:ro" -e NEXGILE_DEV_GH_CA_FILE=/etc/nexgile-dev/fake-github-ca.pem)
  fi
fi

# 5. The runner in platform mode, on the host network (it reaches the fake platform on 127.0.0.1).
docker volume create "$volume" > /dev/null
# RUN-16: the image sets NEXGILE_SANDBOX_REQUIRED=1, so bubblewrap must work: RUN-09's seccomp profile and an unmasked /proc
sandbox_args=(--security-opt "seccomp=$root/infra/runner/security/seccomp-runner.json" --security-opt systempaths=unconfined)
if grep -qs '^nexgile-runner ' /sys/kernel/security/apparmor/profiles; then sandbox_args+=(--security-opt apparmor=nexgile-runner); fi
if ! docker run -d --name "$run_id" --network host --read-only "${sandbox_args[@]}" \
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1g --tmpfs /run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001 \
  -v "$volume:/data" -v "$work/cred:/run/nexgile-cred" \
  -e NEXGILE_RUNNER_MODE=platform -e NEXGILE_ENV=development \
  -e NEXGILE_RPC_HOST=127.0.0.1 -e "NEXGILE_RPC_PORT=$rpc_port" -e NEXGILE_HEALTH_HOST=127.0.0.1 -e "NEXGILE_HEALTH_PORT=$health_port" \
  "${env_args[@]}" ${dev_args[@]+"${dev_args[@]}"} ${local_args[@]+"${local_args[@]}"} ${extra_args[@]+"${extra_args[@]}"} "$image" > /dev/null; then
  echo "FAIL the container did not start"
  exit 1
fi
ready=0
for _ in $(seq 1 240); do
  if curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$health_port/ready" > /dev/null 2>&1; then ready=1; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$run_id" 2> /dev/null)" != true ]; then break; fi
  sleep 0.5
done
if [ "$ready" = 1 ]; then pass "GET /ready answered 200"; else fail "the runner was not ready within 120 s:"; docker logs "$run_id" 2>&1 | tail -n 30; exit 1; fi

ex() { docker exec -w "/data/workspace/$repo" "$run_id" sh -c "$1"; }
log="$(docker logs "$run_id" 2>&1)"

# 6. The clone.
if ex 'test -d .git' && grep 'github.checkout' <<< "$log" | grep -q '"action":"clone","result":"ok"'; then
  pass "cloned $repo into /data/workspace/$repo ($(grep 'github.checkout' <<< "$log" | grep -o '"seconds":[0-9.]*' | head -n 1))"
else
  fail "no clone of $repo: $(grep 'github.checkout' <<< "$log" | tail -n 1)"
fi
if ex '! grep -Eq "x-access-token|ghs_" .git/config' && [ "$(ex 'git remote get-url origin')" = "$runner_web/$repo.git" ]; then
  pass "origin is $runner_web/$repo.git and .git/config holds no token"
else
  fail ".git/config names a token or another origin"
fi

# 7. A push, a pull request and its author.
if ex "git checkout -q -b '$branch' && git commit -q --allow-empty -m 'RUN-03 smoke test' && git push -q -u origin '$branch'" 2> "$work/push.err"; then
  pass "pushed $branch"
else
  fail "push: $(tail -n 3 "$work/push.err")"
fi
base="$(ex 'git symbolic-ref --short refs/remotes/origin/HEAD 2> /dev/null' | sed 's#^origin/##')"
pr_url="$(ex "gh pr create --head '$branch' --base '${base:-main}' --title 'RUN-03 smoke test' --body 'Opened by infra/runner/github-smoke.sh; it closes this pull request when it ends.'" 2> "$work/pr.err" | tail -n 1)"
if [[ "$pr_url" == http*"/pull/"* ]]; then pass "gh pr create opened $pr_url"; else fail "gh pr create: $(tail -n 3 "$work/pr.err")"; pr_url=""; fi
if [ -n "$pr_url" ]; then
  author="$(ex "gh pr view '$pr_url' --json author --jq .author.login" 2> /dev/null)"
  case "$author" in
    "$bot_login" | "app/$app_slug" | "$app_slug") pass "gh pr view: the author is the App's bot ($author)" ;;
    *) fail "gh pr view: the author is '$author', not $bot_login" ;;
  esac
fi

# 8. A repository that is not connected, and the command environment.
if ex "git clone -q '$runner_web/$other.git' /tmp/not-connected" 2> "$work/other.err"; then
  fail "the clone of $other (not connected) succeeded"
elif grep -q 'This repository is not connected to this cloud workspace.' "$work/other.err"; then
  pass "a clone of $other fails with \"This repository is not connected to this cloud workspace.\""
else
  fail "the clone of $other failed without the runner's message: $(tail -n 2 "$work/other.err")"
fi
if ex 'env | grep -Eq "^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN)=|ghs_"'; then
  fail "a command's environment holds a GitHub token"
else
  pass "a command's environment holds no GH_TOKEN, GITHUB_TOKEN or ghs_ value"
fi

# 9. No token in /data or the runner's log.
hits="$(docker exec "$run_id" sh -c 'grep -rlE "ghs_|x-access-token" /data 2> /dev/null | wc -l' | tr -d ' ')"
if [ "$hits" = 0 ]; then pass 'grep -r "ghs_\|x-access-token" /data: 0 files'; else fail "grep -r \"ghs_\\|x-access-token\" /data: $hits files"; fi
if docker logs "$run_id" 2>&1 | grep -Eq 'ghs_[A-Za-z0-9_]{8,}'; then fail "the runner's log holds a token"; else pass "the runner's log holds no token"; fi

echo "$passes passed, $failures failed"
[ "$failures" = 0 ]
