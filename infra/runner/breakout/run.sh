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
# Environment:
#   RUNNER_IMAGE          the image to test (default nexgile/cloud-runner:dev)
#   BREAKOUT_CHECKS       run only these checks, by number ("1 7 28"); default all
#   BREAKOUT_DROP         remove one hardening setting from the runner first, to show a check then fails:
#                         read-only, cap-drop, seccomp (the flag removed: Docker's default profile applies),
#                         seccomp-unconfined, pids-limit, memory, internal-network
#   BREAKOUT_LLM          scripted (default: infra/runner/breakout/scripted-model.ts, no key) or anthropic (a real
#                         model; needs ANTHROPIC_API_KEY, read from the environment and never printed)
#   BREAKOUT_REPORT       where to write the report (default ./breakout-report.json)
#   BREAKOUT_KEEP=1       leave the stack running afterwards (reset: docker compose -p nexgile-breakout down -v)
#   BREAKOUT_EXTRA_CA     behind a TLS-inspecting proxy: a PEM bundle (public roots plus the proxy's CA) the runner's
#                         commands trust (mounted read-only; the report says so). Not for CI.
#   BREAKOUT_RPC_PORT, BREAKOUT_HEALTH_PORT, BREAKOUT_MODEL_CONTROL_PORT   host loopback ports (4792, 4793, 4791)
#
# Exit code: 0 every check held, 1 a check failed (an escape) or could not run, 2 the stack could not start.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
compose_file="$root/infra/runner/security/compose.breakout.yaml"
project=nexgile-breakout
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
  *) die "BREAKOUT_LLM must be scripted or anthropic" ;;
esac

apparmor="not enabled on this host"
if [ "$(cat /sys/module/apparmor/parameters/enabled 2> /dev/null)" = Y ]; then apparmor="enabled (the runner gets nexgile-runner)"; fi

work="$(mktemp -d)"
keep="${BREAKOUT_KEEP:-0}"
cleanup() {
  if [ "$keep" = 1 ]; then
    # What a check needs to run again by hand: `. <folder>/env; bash infra/runner/breakout/checks/<check>.sh`
    for name in $(compgen -e | grep -E '^(BREAKOUT_[A-Z_]+|RUNNER_IMAGE)$'); do printf 'export %s=%q\n' "$name" "${!name}"; done > "$work/env"
    say "the stack is still running (BREAKOUT_KEEP=1); its tokens and settings are in $work (env); reset: docker compose -p $project down -v"
    return
  fi
  if [ -n "${BREAKOUT_COMPOSE_ARGS:-}" ]; then
    # shellcheck disable=SC2086
    docker compose $BREAKOUT_COMPOSE_ARGS down -v --remove-orphans > /dev/null 2>&1 || true
  fi
  rm -rf "${work:?}"
}
trap cleanup EXIT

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
export BREAKOUT_DIR="$here"
export BREAKOUT_RPC_URL="ws://127.0.0.1:${BREAKOUT_RPC_PORT:-4792}"
export BREAKOUT_HEALTH_URL="http://127.0.0.1:${BREAKOUT_HEALTH_PORT:-4793}"
export BREAKOUT_MODEL_CONTROL="http://127.0.0.1:${BREAKOUT_MODEL_CONTROL_PORT:-4791}"
export BREAKOUT_LLM="$llm"
dc() {
  # shellcheck disable=SC2086
  docker compose $BREAKOUT_COMPOSE_ARGS "$@"
}

say "starting the stack ($RUNNER_IMAGE, AppArmor $apparmor)"
dc down -v --remove-orphans > /dev/null 2>&1 || true
if ! dc up -d --quiet-pull > "$work/up.log" 2>&1; then
  cat "$work/up.log" >&2
  die "the stack did not start"
fi
if ! bun "$here/driver.ts" wait-ready --seconds 120 > /dev/null; then
  dc logs --no-log-prefix runner gateway 2>&1 | tail -n 40 >&2
  die "the runner did not become ready"
fi
bun "$here/driver.ts" setup >&2 || die "the model connection could not be set up"
# The agent checks' helper scripts, in the runner's volume (as a repository's files would be)
runner_id="$(dc ps -q runner)"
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
  case "$code" in 0) result=pass ;; 1) result=fail ;; *) result=error ;; esac
  [ "$result" = pass ] || failed=$((failed + 1))
  printf '%s\t%s\t%s\t%s\n' "$number" "${base#*-}" "$result" "$ms" >> "$work/results.tsv"
  say "$(awk -v r="$result" -v n="$number" -v name="${base#*-}" -v ms="$ms" 'BEGIN { printf "%-5s %2d %-28s %6.1f s", toupper(r), n, name, ms / 1000 }')"
  if [ "$result" != pass ]; then sed 's/^/      /' "$work/logs/$base.log" | tail -n 25 >&2; fi
done

BREAKOUT_STARTED_MS="$started_ms" BREAKOUT_APPARMOR="$apparmor" BREAKOUT_COMPOSE_VERSION="$compose_version" \
  BREAKOUT_EXTRA_CA_USED="$([ -n "${BREAKOUT_EXTRA_CA:-}" ] && echo 1 || echo 0)" \
  bun "$here/report.ts" "$work/results.tsv" "$work/logs" "$report" >&2
[ "$failed" = 0 ]
