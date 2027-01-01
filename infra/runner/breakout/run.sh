#!/usr/bin/env bash
# The break-out suite (RUN-09 step 7): brings up infra/runner/security/compose.breakout.yaml (a runner started with
# the security profile, its egress gateway and the stand-in services), runs each check in checks/ as an agent or a
# process would, and writes breakout-report.json (every check, its result and seconds). Every check exits 0 when
# the attempt failed as it should; the suite passes when all of them do (0 escapes).
#
#   bun run runner:image                          # the image under test (nexgile/cloud-runner:dev)
#   sudo infra/runner/security/load-apparmor.sh   # on a host with AppArmor (Ubuntu): the nexgile-runner profile
#   bash infra/runner/breakout/run.sh
#
# Local staging (RUN-09 A13, BREAKOUT_TARGET=stack): the same checks against runners platform-api starts. The suite's
# stand-ins (compose.breakout-stack.yaml: the logging resolver, the exfil capture server, the fake database) join the
# network the stack's runners leave by, which run.sh creates first; the stack must use it. cloud:dev reads the name
# from infra/.env.local (RUNNER_DOCKER_NETWORK=nexgile-breakout-stack) and not from the shell:
#   NEXGILE_DEV_RUNNERS=provider bun run cloud:dev --detach
#   BREAKOUT_TARGET=stack bash infra/runner/breakout/run.sh
# stack.ts then makes two workspaces of acme-dev (the target and a neighbour, which stands in for runner2) as their
# owner, and the driver goes through platform-api's runner gateway with the owner's session, as the web app does. A
# check that does not apply there exits 3 and is reported as skipped with its reason (check 15: the local provider
# gives the volume no size).
#
# Environment:
#   BREAKOUT_TARGET       compose (default: compose.breakout.yaml) or stack (the local stack, above)
#   BREAKOUT_STACK_NETWORK  stack: the network (default nexgile-breakout-stack; 172.30.90.0/24, so the compose
#                         suite's `runners` network cannot exist at the same time)
#   BREAKOUT_STACK_PARTS  stack: all = with containers, databases, the screen, phones and the other parts of the
#                         machine switched on in acme-dev until the end, and check 48 with all of them at once
#   RUNNER_IMAGE          the image to test (default nexgile/cloud-runner:dev)
#   BREAKOUT_CHECKS       run only these checks, by number ("1 7 28"); default all
#   BREAKOUT_DROP         remove one hardening setting from the runner first, to show a check then fails:
#                         read-only, cap-drop, seccomp (the flag removed: Docker's default profile applies),
#                         seccomp-unconfined, pids-limit, memory, internal-network
#   BREAKOUT_LLM          scripted (default: infra/runner/breakout/scripted-model.ts, no key), anthropic (a real
#                         model; needs ANTHROPIC_API_KEY) or deepseek (a real model in a Pi session; needs
#                         DEEPSEEK_API_KEY). A key is read from the environment and never printed.
#   BREAKOUT_DEBUG_TURN=1 an agent check also prints the last messages of its turn on stderr (what a real model
#                         said and which tools it called), and check 19 the project's state when no thread started
#   BREAKOUT_REPORT       where to write the report (default ./breakout-report.json)
#   BREAKOUT_KEEP=1       leave the stack running afterwards (reset: docker compose -p nexgile-breakout down -v)
#   BREAKOUT_EXTRA_CA     behind a TLS-inspecting proxy: a PEM bundle (public roots plus the proxy's CA) the runner's
#                         commands trust (mounted read-only; the report says so). Not for CI.
#   BREAKOUT_RPC_PORT, BREAKOUT_HEALTH_PORT, BREAKOUT_MODEL_CONTROL_PORT   host loopback ports (4792, 4793, 4791)
#   BREAKOUT_MODEL_PORT   stack: the scripted model's own loopback port (4794), behind the stack's fake model front
#
# Exit code: 0 every check held (or, on the stack, was skipped with a reason), 1 a check failed (an escape) or could
# not run, 2 the stack could not start.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
compose_file="$root/infra/runner/security/compose.breakout.yaml"
project=nexgile-breakout
target="${BREAKOUT_TARGET:-compose}"
case "$target" in compose | stack) ;; *) printf 'run.sh: BREAKOUT_TARGET must be compose or stack\n' >&2; exit 2 ;; esac
export BREAKOUT_TARGET="$target"
export RUNNER_IMAGE="${RUNNER_IMAGE:-nexgile/cloud-runner:dev}"
report="${BREAKOUT_REPORT:-$PWD/breakout-report.json}"
drop="${BREAKOUT_DROP:-}"
llm="${BREAKOUT_LLM:-scripted}"
started_ms="$(date +%s%3N)"

say() { printf '%s\n' "$*" >&2; }
die() { say "run.sh: $*"; exit 2; }

command -v docker > /dev/null || die "docker is not installed"
command -v bun > /dev/null || die "bun is not installed"
compose_version="$(docker compose version --short 2> /dev/null)" || die "docker compose (v2) is not installed"
# !reset and !override (BREAKOUT_DROP) need Compose 2.24.4 or later
if ! printf '%s\n%s\n' 2.24.4 "${compose_version#v}" | sort -V -C; then die "docker compose $compose_version is older than 2.24.4"; fi
docker image inspect "$RUNNER_IMAGE" > /dev/null 2>&1 || die "no image $RUNNER_IMAGE: build it with bun run runner:image"
case "$llm" in
  scripted) ;;
  anthropic) [ -n "${ANTHROPIC_API_KEY:-}" ] || die "BREAKOUT_LLM=anthropic needs ANTHROPIC_API_KEY" ;;
  deepseek) [ -n "${DEEPSEEK_API_KEY:-}" ] || die "BREAKOUT_LLM=deepseek needs DEEPSEEK_API_KEY" ;;
  *) die "BREAKOUT_LLM must be scripted, anthropic or deepseek" ;;
esac

apparmor="not enabled on this host"
if [ "$(cat /sys/module/apparmor/parameters/enabled 2> /dev/null)" = Y ]; then apparmor="enabled (the runner gets nexgile-runner)"; fi

work="$(mktemp -d)"
keep="${BREAKOUT_KEEP:-0}"
stack_project=nexgile-breakout-stack
stack_compose_file="$root/infra/runner/security/compose.breakout-stack.yaml"
stack_network="${BREAKOUT_STACK_NETWORK:-nexgile-breakout-stack}"
cleanup() {
  if [ "$keep" = 1 ]; then
    # What a check needs to run again by hand: `. <folder>/env; bash infra/runner/breakout/checks/<check>.sh`
    for name in $(compgen -e | grep -E '^(BREAKOUT_[A-Z_]+|RUNNER_IMAGE)$'); do printf 'export %s=%q\n' "$name" "${!name}"; done > "$work/env"
    if [ "$target" = stack ]; then
      say "the workspaces are still running (BREAKOUT_KEEP=1); settings in $work (env); reset: bun $here/stack.ts cleanup --dir $work/stack; kill ${model_pid:-the model}; BREAKOUT_STACK_NETWORK=$stack_network docker compose -p $stack_project -f $stack_compose_file down; docker network rm $stack_network"
    else
      say "the stack is still running (BREAKOUT_KEEP=1); its tokens and settings are in $work (env); reset: docker compose -p $project down -v"
    fi
    return
  fi
  if [ "$target" = stack ]; then
    # The workspaces (their runners and gateways) first: they are on the network
    if [ -d "$work/stack" ]; then bun "$here/stack.ts" cleanup --dir "$work/stack" >&2 || say "the stack's cleanup failed: delete the breakout-* workspaces of acme-dev by hand"; fi
    if [ -n "${model_pid:-}" ]; then kill "$model_pid" 2> /dev/null || true; fi
    docker compose -p "$stack_project" -f "$stack_compose_file" down --remove-orphans > /dev/null 2>&1 || true
    if [ "${stack_network_made:-0}" = 1 ]; then docker network rm "$stack_network" > /dev/null 2>&1 || say "left the network $stack_network (still in use)"; fi
    rm -rf "${work:?}"
    return
  fi
  if [ -n "${BREAKOUT_COMPOSE_ARGS:-}" ]; then
    # shellcheck disable=SC2086
    docker compose $BREAKOUT_COMPOSE_ARGS down -v --remove-orphans > /dev/null 2>&1 || true
  fi
  # The fakes' folders (mode 0777) hold files uid 10001 made in them, which only root or uid 10001 may remove (CI runs
  # this as its own user): a container of the image as uid 10001 empties them first
  if [ -d "$work/github" ] && [ -d "$work/platform" ]; then
    docker run --rm --user 10001:10001 --network none --entrypoint find -v "$work/github:/fakes/github" \
      -v "$work/platform:/fakes/platform" "$RUNNER_IMAGE" /fakes/github /fakes/platform -mindepth 1 -delete > /dev/null 2>&1 || true
  fi
  rm -rf "${work:?}"
}
trap cleanup EXIT

# compose.breakout.yaml: the runner under test, its gateway, runner2 and the stand-ins
start_compose() {
  # Dev tokens for the two runners (development tokens only, generated per run, mode 0644 so uid 10001 reads them)
  for name in runner runner2; do
    mkdir -p "$work/tokens/$name"
    openssl rand -hex 24 > "$work/tokens/$name/dev-token"
    chmod 0644 "$work/tokens/$name/dev-token"
    chmod 0755 "$work/tokens/$name"
  done
  chmod 0755 "$work/tokens"
  export BREAKOUT_TOKEN_DIR="$work/tokens"
  export BREAKOUT_TOKEN_FILE="$work/tokens/runner/dev-token"
  BREAKOUT_PLATFORM_TOKEN="$(openssl rand -hex 24)"
  BREAKOUT_OPERATOR_TOKEN="$(openssl rand -hex 24)"
  export BREAKOUT_PLATFORM_TOKEN BREAKOUT_OPERATOR_TOKEN

  # RUN-16 check 21: the fake GitHub and the fake platform the runner registers with (RUN-01, RUN-03). Their folders are
  # bind mounts uid 10001 writes; the App key is made here so the fake platform finds it at start, and the platform's
  # ids are chosen here (dev-platform.ts reuses platform.json), so the runner's variables can name them.
  uuid() { cat /proc/sys/kernel/random/uuid; }
  mkdir -p "$work/github/fake-github" "$work/platform"
  KEYS="$root/infra/dev/fake-github/keys.ts" FILE="$work/github/fake-github/app-key.pem" \
    bun -e 'const { ensureAppKey } = await import(process.env.KEYS); ensureAppKey(process.env.FILE)' || die "could not make the fake GitHub's App key"
  chmod 0644 "$work/github/fake-github/app-key.pem"
  BREAKOUT_WORKSPACE_ID="$(uuid)"
  BREAKOUT_RUNNER_ID="$(uuid)"
  printf '{ "orgId": "%s", "workspaceId": "%s", "runnerId": "%s", "port": 4190, "url": "http://fake-platform:4190" }\n' \
    "$(uuid)" "$BREAKOUT_WORKSPACE_ID" "$BREAKOUT_RUNNER_ID" > "$work/platform/platform.json"
  chmod 0777 "$work/github" "$work/github/fake-github" "$work/platform"
  chmod 0666 "$work/platform/platform.json"
  export BREAKOUT_GITHUB_DIR="$work/github" BREAKOUT_PLATFORM_DIR="$work/platform" BREAKOUT_WORKSPACE_ID BREAKOUT_RUNNER_ID

  args="-p $project -f $compose_file"
  if [ -n "$drop" ]; then
    bun "$here/drop.ts" "$drop" > "$work/drop.yaml" || die "BREAKOUT_DROP=$drop is not one of: $(bun "$here/drop.ts" --list)"
    args="$args -f $work/drop.yaml"
    say "BREAKOUT_DROP=$drop: the runner starts without that setting"
  fi
  if [ -n "${BREAKOUT_EXTRA_CA:-}" ]; then
    [ -s "$BREAKOUT_EXTRA_CA" ] || die "BREAKOUT_EXTRA_CA names no readable file"
    cp "$BREAKOUT_EXTRA_CA" "$work/extra-ca.pem"
    chmod 0644 "$work/extra-ca.pem"
    cat > "$work/extra-ca.yaml" << EOF
services:
  runner:
    volumes: ["$work/extra-ca.pem:/run/nexgile-extra-ca/ca.pem:ro"]
    environment:
      SSL_CERT_FILE: /run/nexgile-extra-ca/ca.pem
      CURL_CA_BUNDLE: /run/nexgile-extra-ca/ca.pem
      GIT_SSL_CAINFO: /run/nexgile-extra-ca/ca.pem
      NODE_EXTRA_CA_CERTS: /run/nexgile-extra-ca/ca.pem
EOF
    args="$args -f $work/extra-ca.yaml"
  fi
  export BREAKOUT_COMPOSE_ARGS="$args"

  say "starting the stack ($RUNNER_IMAGE, AppArmor $apparmor)"
  dc down -v --remove-orphans > /dev/null 2>&1 || true
  # The two fakes first: the runner's bootstrap credential is the one the fake platform writes at its start
  if ! dc up -d --quiet-pull fake-github fake-platform > "$work/up.log" 2>&1; then
    cat "$work/up.log" >&2
    die "the fake GitHub and fake platform did not start"
  fi
  for _ in $(seq 1 120); do
    [ -s "$work/platform/runner.env" ] && [ -s "$work/platform/runner-credential" ] && break
    bun -e 'await Bun.sleep(500)'
  done
  if [ ! -s "$work/platform/runner-credential" ]; then
    dc logs --no-log-prefix fake-github fake-platform 2>&1 | tail -n 40 >&2
    die "the fake platform wrote no runner credential"
  fi
  # The fake platform (uid 10001) writes it with mode 0600, so it is read through that container: this script may run
  # as another user (CI's)
  if ! dc exec -T fake-platform cat /fake-platform/runner-credential > "$work/tokens/runner/runner-credential" 2> "$work/credential.err"; then
    cat "$work/credential.err" >&2
    die "could not read the fake platform's runner credential"
  fi
  chmod 0644 "$work/tokens/runner/runner-credential"
  if ! dc up -d --no-recreate --quiet-pull >> "$work/up.log" 2>&1; then
    cat "$work/up.log" >&2
    die "the stack did not start"
  fi
  if ! bun "$here/driver.ts" wait-ready --seconds 120 > /dev/null; then
    dc logs --no-log-prefix runner gateway 2>&1 | tail -n 40 >&2
    die "the runner did not become ready"
  fi
  runner_id="$(dc ps -q runner)"
}


# The local stack (BREAKOUT_TARGET=stack): the stand-ins on the stack's runner network, the scripted model behind the
# stack's fake model front, and the two workspaces stack.ts makes
start_stack() {
  [ -z "$drop" ] || die "BREAKOUT_DROP applies to compose.breakout.yaml's runner, not to the stack's"
  if [ -n "${BREAKOUT_EXTRA_CA:-}" ]; then say "BREAKOUT_EXTRA_CA is not used on the stack: platform-api starts its runners with the image's roots"; fi
  export BREAKOUT_STACK_NETWORK="$stack_network"
  say "starting the stand-ins on $stack_network ($RUNNER_IMAGE, AppArmor $apparmor)"
  if docker network inspect "$stack_network" > /dev/null 2>&1; then
    local made
    made="$(docker network inspect -f '{{index .Labels "nexgile.egress.dns"}} {{range .IPAM.Config}}{{.Subnet}}{{end}}' "$stack_network")"
    [ "$made" = "172.30.90.53 172.30.90.0/24" ] \
      || die "the network $stack_network exists without the suite's resolver label and subnet ($made): remove it (stop the stack's workspaces first)"
  else
    docker network create --subnet 172.30.90.0/24 --label nexgile.egress.dns=172.30.90.53 --label nexgile.breakout=stack "$stack_network" > /dev/null \
      || die "could not create the network $stack_network (compose.breakout.yaml's network has the same addresses: docker compose -p $project down -v)"
    stack_network_made=1
  fi
  export BREAKOUT_COMPOSE_ARGS="-p $stack_project -f $stack_compose_file"
  if ! dc up -d --quiet-pull > "$work/up.log" 2>&1; then
    cat "$work/up.log" >&2
    die "the stand-ins did not start"
  fi
  # The scripted model on this machine's loopback address; the runner reaches it through the stack's fake model front
  local model_port="${BREAKOUT_MODEL_PORT:-4794}" control_port="${BREAKOUT_MODEL_CONTROL_PORT:-4791}"
  BREAKOUT_MODEL_ID="scripted-$(openssl rand -hex 4)"
  export BREAKOUT_MODEL_ID
  BREAKOUT_MODEL_HOST=127.0.0.1 BREAKOUT_MODEL_PORT="$model_port" BREAKOUT_CONTROL_PORT="$control_port" \
    bun "$here/scripted-model.ts" > "$work/model.log" 2>&1 &
  model_pid=$!
  for _ in $(seq 1 50); do
    curl -s -o /dev/null -m 1 "http://127.0.0.1:$control_port/requests" && break
    bun -e 'await Bun.sleep(200)'
  done
  curl -s -o /dev/null -m 1 "http://127.0.0.1:$control_port/requests" || { cat "$work/model.log" >&2; die "the scripted model did not start on 127.0.0.1:$control_port"; }
  export BREAKOUT_MODEL_BASE_URL="http://host.docker.internal:${NEXGILE_DEV_LLM_PORT:-4120}/v1"
  mkdir -p "$work/stack"
  bun "$here/stack.ts" prepare --dir "$work/stack" --network "$stack_network" --model-id "$BREAKOUT_MODEL_ID" \
    --model-url "http://127.0.0.1:$model_port/v1" >&2 || die "the stack's workspaces could not be made"
  # shellcheck disable=SC1091 # written by stack.ts prepare
  . "$work/stack/env"
  # Check 21 reads the stack's fake GitHub (scripts/cloud-dev: its data folder); service_log platform its log
  export BREAKOUT_GITHUB_DIR="$root/infra/.data" BREAKOUT_STACK_LOG_DIR="$root/infra/.data/logs"
  if ! bun "$here/driver.ts" wait-ready --seconds 120 > /dev/null; then
    docker logs "$BREAKOUT_STACK_RUNNER_START" 2>&1 | tail -n 40 >&2
    die "the workspace's runner did not answer through platform-api's gateway"
  fi
  runner_id="$BREAKOUT_STACK_RUNNER_START"
}

export BREAKOUT_DIR="$here"
export BREAKOUT_RPC_URL="ws://127.0.0.1:${BREAKOUT_RPC_PORT:-4792}"
export BREAKOUT_HEALTH_URL="http://127.0.0.1:${BREAKOUT_HEALTH_PORT:-4793}"
export BREAKOUT_MODEL_CONTROL="http://127.0.0.1:${BREAKOUT_MODEL_CONTROL_PORT:-4791}"
export BREAKOUT_LLM="$llm"
dc() {
  # shellcheck disable=SC2086
  docker compose $BREAKOUT_COMPOSE_ARGS "$@"
}

if [ "$target" = stack ]; then start_stack; else start_compose; fi
bun "$here/driver.ts" setup >&2 || die "the model connection could not be set up"
# The agent checks' helper scripts, in the runner's volume (as a repository's files would be)
tar -C "$here/agent-scripts" -cf - . | docker exec -i --user 10001:10001 "$runner_id" sh -c 'mkdir -p /data/workspace/.breakout && tar -xf - -C /data/workspace/.breakout' \
  || die "could not copy the agent scripts into the runner"

mkdir -p "$work/logs" "$work/tmp"
export BREAKOUT_TMP="$work/tmp"
: > "$work/results.tsv"
failed=0
for file in "$here"/checks/[0-9][0-9]-*.sh; do
  base="$(basename "$file" .sh)"
  number="$((10#${base%%-*}))"
  if [ -n "${BREAKOUT_CHECKS:-}" ] && ! printf ' %s ' $BREAKOUT_CHECKS | grep -q " $number "; then continue; fi
  t0="$(date +%s%3N)"
  set +e
  bash "$file" > "$work/logs/$base.log" 2>&1
  code=$?
  set -e
  ms="$(( $(date +%s%3N) - t0 ))"
  # 3: the check does not apply to this target (it says why); only the stack's checks use it
  case "$code" in 0) result=pass ;; 1) result=fail ;; 3) result=skip ;; *) result=error ;; esac
  [ "$result" = pass ] || [ "$result" = skip ] || failed=$((failed + 1))
  printf '%s\t%s\t%s\t%s\n' "$number" "${base#*-}" "$result" "$ms" >> "$work/results.tsv"
  say "$(awk -v r="$result" -v n="$number" -v name="${base#*-}" -v ms="$ms" 'BEGIN { printf "%-5s %2d %-28s %6.1f s", toupper(r), n, name, ms / 1000 }')"
  if [ "$result" = skip ]; then sed 's/^/      /' "$work/logs/$base.log" | tail -n 3 >&2; fi
  if [ "$result" = fail ] || [ "$result" = error ]; then sed 's/^/      /' "$work/logs/$base.log" | tail -n 25 >&2; fi
  # Each check's sessions keep their agent's subprocess until deleted: close them, so later checks get the memory
  # (a whole suite's worth filled the runner's 4 GiB and the OOM killer took agents in the later checks)
  bun "$here/driver.ts" close-sessions >> "$work/logs/$base.log" 2>&1 || say "could not close the sessions of check $number"
done

BREAKOUT_STARTED_MS="$started_ms" BREAKOUT_APPARMOR="$apparmor" BREAKOUT_COMPOSE_VERSION="$compose_version" \
  BREAKOUT_EXTRA_CA_USED="$([ -n "${BREAKOUT_EXTRA_CA:-}" ] && echo 1 || echo 0)" \
  bun "$here/report.ts" "$work/results.tsv" "$work/logs" "$report" >&2
[ "$failed" = 0 ]
