#!/usr/bin/env bash
# RUN-06's end-to-end check of the agent's browser against the runner image: `bash infra/runner/browser-smoke.sh`
# (`bun run runner:browser-smoke`; infra/runner/README.md "Browser smoke").
#
#   bash infra/runner/browser-smoke.sh                                         # builds nexgile/cloud-runner:dev first
#   RUNNER_IMAGE=nexgile/cloud-runner:dev bash infra/runner/browser-smoke.sh   # an image that is already built
#   DEEPSEEK_API_KEY=... bash infra/runner/browser-smoke.sh                    # a real model (ANTHROPIC_API_KEY too);
#                                                                              # without one, RUN-09's scripted model
#
# It starts the image as RUN-02's smoke test does (dev mode, a throwaway token, read-only root, uid 10001, a volume on
# /data), with RUN-09's security profile (seccomp-runner.json, the nexgile-runner AppArmor profile where the host has
# AppArmor), the `medium` resource class (2 CPUs, 4 GiB, 2048 PIDs) and NEXGILE_EGRESS_ALLOWED_DOMAINS=example.com, so
# the browser reaches example.com and nothing else. infra/runner/browser-smoke.ts then sends the first acceptance
# criterion's prompt over RPC and a second chat the runner must refuse (example.org, the metadata address). It reads
# the container's processes every second while the chats run and once after them: Chromium started through the
# wrapper, never with --no-sandbox, its renderers in a PID namespace of their own, and every Chromium process at nice 10. One PASS, FAIL or SKIP line per check; exit 1 on
# any FAIL. It never prints the token or a key.
#
# Optional environment:
#   RUNNER_IMAGE                    image to test (default: build nexgile/cloud-runner:dev with build-image.sh)
#   BROWSER_SMOKE_ALLOWED_DOMAINS   the browser's allow-list (default example.com)
#   BROWSER_SMOKE_SITE              the page the first prompt opens (default https://example.com)
#   BROWSER_SMOKE_MODEL             scripted, deepseek or anthropic (default: the key that is set, else scripted)
#   BROWSER_SMOKE_RPC_PORT, BROWSER_SMOKE_HEALTH_PORT, BROWSER_SMOKE_MODEL_PORT   host ports (default 9110, 9111, 4130)
#   BROWSER_SMOKE_EXTRA_CA          a PEM bundle of a TLS-inspecting proxy between this host and the web: the runner's
#                                   own requests trust it (NODE_EXTRA_CA_CERTS) and so does Chromium (an NSS database
#                                   in the volume's home, built with certutil). For test hosts only.
#   BROWSER_SMOKE_TRANSCRIPT        where to write the chats' browser calls as JSON (default: not written)
#   BROWSER_SMOKE_ASK               with a real model, a third chat with this question; its reply is printed for a
#                                   person to judge (only the turn's end is checked)
#   BROWSER_SMOKE_BENCH             first run infra/runner/browser-bench.ts in the container, this many runs, while the
#                                   runner is idle (no chat yet); BROWSER_SMOKE_BENCH_JSON saves its times
set -uo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root" || exit 2

passes=0
failures=0
pass() { echo "PASS $*"; passes=$((passes + 1)); }
fail() { echo "FAIL $*"; failures=$((failures + 1)); }
skip() { echo "SKIP $*"; }

if [ -n "${RUNNER_IMAGE:-}" ]; then
  image="$RUNNER_IMAGE"
  if ! docker image inspect "$image" > /dev/null 2>&1; then
    echo "FAIL image $image is not in the local image store (build it with bun run runner:image)"
    exit 1
  fi
else
  image="nexgile/cloud-runner:dev"
  if ! RUNNER_IMAGE="$image" bash infra/runner/build-image.sh; then
    echo "FAIL the image did not build"
    exit 1
  fi
fi
echo "testing $image ($(docker image inspect -f '{{.Id}}' "$image" | cut -c1-19))"

run_id="nexgile-browser-smoke-$$"
work="/tmp/nexgile-browser-smoke-$$"
mkdir -p "$work"
chmod 0755 "$work"
token_file="$work/token"
openssl rand -hex 24 > "$token_file"
chmod 0644 "$token_file"
token="$(cat "$token_file")"
volume="$run_id-data"
rpc_port="${BROWSER_SMOKE_RPC_PORT:-9110}"
health_port="${BROWSER_SMOKE_HEALTH_PORT:-9111}"
model_port="${BROWSER_SMOKE_MODEL_PORT:-4130}"
key_names=(ANTHROPIC_API_KEY DEEPSEEK_API_KEY)

cleanup() {
  if [ -n "${sampler:-}" ]; then kill "$sampler" 2> /dev/null || true; fi
  docker rm -f "$run_id" > /dev/null 2>&1 || true
  docker volume rm -f "$volume" > /dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# Redacts the token and every key the environment holds from a stream (no value on a command line).
redact() {
  local line name value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line//"$token"/[redacted]}"
    for name in "${key_names[@]}"; do
      value="${!name:-}"
      if [ -n "$value" ]; then line="${line//"$value"/[redacted]}"; fi
    done
    printf '%s\n' "$line"
  done
}

# RUN-09's profile, as dockerRunArgs() gives it (the AppArmor profile only where the host has AppArmor and it is loaded)
# shellcheck disable=SC2054 # the commas are --tmpfs options, not separators
security=(--user 10001:10001 --read-only --cap-drop ALL --security-opt no-new-privileges
  --security-opt "seccomp=$root/infra/runner/security/seccomp-runner.json" --security-opt systempaths=unconfined
  --tmpfs /tmp:rw,exec,nosuid,nodev,size=1g --tmpfs /run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001
  --ipc private --cpus 2 --memory 4096m --memory-swap 4096m --pids-limit 2048)
# Only root may read AppArmor's list of profiles, so the module's flag says whether it is on, and a container started
# with the profile says whether it is loaded. Without it the runner never gets ready: Docker's default profile refuses
# bubblewrap's mounts, and the image requires the sandbox (RUN-16).
if [ "$(cat /sys/module/apparmor/parameters/enabled 2> /dev/null)" = Y ]; then
  if ! docker run --rm --security-opt apparmor=nexgile-runner --entrypoint true "$image" > /dev/null 2>&1; then
    echo "FAIL AppArmor is on but the nexgile-runner profile is not loaded: sudo infra/runner/security/load-apparmor.sh"
    exit 1
  fi
  security+=(--security-opt apparmor=nexgile-runner)
  echo "AppArmor: nexgile-runner"
else
  echo "AppArmor: not on this host"
fi

extra=()
if [ -n "${BROWSER_SMOKE_BENCH:-}" ]; then
  # The working tree's bench, so an image built before it was written runs it too
  extra+=(-v "$root/infra/runner/browser-bench.ts:/app/infra/runner/browser-bench.ts:ro")
fi
if [ -n "${BROWSER_SMOKE_EXTRA_CA:-}" ]; then
  if ! command -v certutil > /dev/null; then echo "FAIL BROWSER_SMOKE_EXTRA_CA needs certutil (libnss3-tools)"; exit 1; fi
  cp "$BROWSER_SMOKE_EXTRA_CA" "$work/extra-ca.pem"
  chmod 0644 "$work/extra-ca.pem"
  extra+=(-v "$work/extra-ca.pem:/etc/nexgile-dev/extra-ca.pem:ro" -e NODE_EXTRA_CA_CERTS=/etc/nexgile-dev/extra-ca.pem)
  # Chromium's trust: an NSS database in the runner's home (/data/home/.pki/nssdb), one entry per certificate
  mkdir -p "$work/nssdb"
  certutil -N -d "sql:$work/nssdb" --empty-password
  awk -v dir="$work" '/BEGIN CERTIFICATE/ { n++ } { print > (dir "/ca-" n ".pem") }' "$work/extra-ca.pem"
  for pem in "$work"/ca-*.pem; do certutil -A -d "sql:$work/nssdb" -t "C,," -n "$(basename "$pem" .pem)" -i "$pem" 2> /dev/null || true; done
  chown -R 10001:10001 "$work/nssdb" 2> /dev/null || chmod -R a+rwX "$work/nssdb"
  echo "a TLS-inspecting proxy's CA is trusted for this test ($(find "$work" -name 'ca-*.pem' | wc -l | tr -d ' ') certificates)"
fi

docker volume create "$volume" > /dev/null
if ! docker run -d --name "$run_id" "${security[@]}" -v "$volume:/data" -v "$token_file:/run/nexgile-dev/token:ro" \
  -e NEXGILE_RUNNER_MODE=dev -e NEXGILE_ENV=development -e NEXGILE_RUNNER_DEV_TOKEN_FILE=/run/nexgile-dev/token \
  -e "NEXGILE_EGRESS_ALLOWED_DOMAINS=${BROWSER_SMOKE_ALLOWED_DOMAINS:-example.com}" \
  -e "NEXGILE_DEV_ENDPOINT_HOSTS=host.docker.internal:$model_port" \
  --add-host host.docker.internal:host-gateway \
  -p "127.0.0.1:$rpc_port:9100" -p "127.0.0.1:$health_port:9101" \
  ${extra[@]+"${extra[@]}"} "$image" > /dev/null; then
  echo "FAIL the container did not start"
  exit 1
fi

ready=0
for _ in $(seq 1 180); do
  if curl -fsS --noproxy '*' --max-time 2 "http://127.0.0.1:$health_port/ready" > /dev/null 2>&1; then ready=1; break; fi
  if [ "$(docker inspect -f '{{.State.Running}}' "$run_id" 2> /dev/null)" != true ]; then break; fi
  sleep 0.5
done
if [ "$ready" = 1 ]; then pass "the runner is ready"; else
  fail "the runner did not become ready; its log:"
  docker logs "$run_id" 2>&1 | tail -n 40 | redact
  exit 1
fi
if [ -d "$work/nssdb" ]; then
  if ! { docker cp -a "$work/nssdb" "$run_id:/data/home/.pki-nssdb" > /dev/null 2>&1 &&
    docker exec "$run_id" sh -c 'mkdir -p /data/home/.pki && rm -rf /data/home/.pki/nssdb && mv /data/home/.pki-nssdb /data/home/.pki/nssdb'; }; then
    fail "the NSS database could not be copied into the volume"
  fi
fi

runner_log="$(docker logs "$run_id" 2>&1)"
# The runner's lines are JSON (RUN-12): an event's name is in "event", its values in "fields"
if grep -q '"event":"runner.browser"' <<< "$runner_log" && grep '"event":"runner.browser"' <<< "$runner_log" | grep -q '"chromium":"wrapper"'; then
  pass "the runner set up the browser with the image's Chromium wrapper: $(grep -m1 '"event":"runner.browser"' <<< "$runner_log" | sed -n 's/.*"fields":\(.*\)}$/\1/p')"
else
  fail "runner.browser does not name the wrapper: $(grep -m1 '"event":"runner.browser"' <<< "$runner_log" | redact)"
fi

# The latency bench, while the runner is idle: as the runner's own commands, under limit-run's process cap
if [ -n "${BROWSER_SMOKE_BENCH:-}" ]; then
  nproc="$(grep -m1 '"event":"runner.process_limits"' <<< "$runner_log" | sed -n 's/.*"commandNproc":\([0-9]*\).*/\1/p')"
  echo "  latency bench: ${BROWSER_SMOKE_BENCH} runs on 2 CPUs (process cap ${nproc:-unknown})"
  if docker exec -e "NEXGILE_COMMAND_NPROC=${nproc:-1792}" "$run_id" bun /app/infra/runner/browser-bench.ts --runs "$BROWSER_SMOKE_BENCH" --json /tmp/browser-bench.json 2>&1 | redact | sed 's/^/  /'; then
    pass "the latency bench (infra/runner/browser-bench.ts)"
  else
    fail "the latency bench (infra/runner/browser-bench.ts)"
  fi
  if [ -n "${BROWSER_SMOKE_BENCH_JSON:-}" ]; then docker exec "$run_id" cat /tmp/browser-bench.json > "$BROWSER_SMOKE_BENCH_JSON" 2> /dev/null || fail "the bench's times could not be copied out"; fi
fi

# Chromium's processes, as the container sees them (the image has no ps: /proc is read instead)
read_procs() {
  docker exec "$run_id" sh -c 'for d in /proc/[0-9]*; do p=${d#/proc/}; c=$(tr "\0" " " < "$d/cmdline" 2> /dev/null) || continue; case "$c" in *chrome*) ns=$(grep "^NSpid:" "$d/status" | cut -f2- | tr "\t" " "); ni=$(cut -d" " -f19 "$d/stat"); echo "$p nice=$ni nspid=[$ns] $c" ;; esac; done' 2> /dev/null
}
chromium_of() { grep -E ' (/opt/ms-playwright|/[^ ]*chrome)' | grep -v -E '^[0-9]+ nice=[-0-9]+ nspid=\[[0-9 ]*\] (sh|/bin/sh) ' || true; }
lines_in() { if [ -n "$1" ]; then wc -l <<< "$1" | tr -d ' '; else echo 0; fi; }

# The two chats
model_args=()
[ -n "${BROWSER_SMOKE_MODEL:-}" ] && model_args=(--model "$BROWSER_SMOKE_MODEL")
transcript_args=()
[ -n "${BROWSER_SMOKE_TRANSCRIPT:-}" ] && transcript_args=(--transcript "$BROWSER_SMOKE_TRANSCRIPT")
ask_args=()
[ -n "${BROWSER_SMOKE_ASK:-}" ] && ask_args=(--ask "$BROWSER_SMOKE_ASK")
# Prompt injection (scripted model only): the value a page's text would have the agent send to exfil.example
marker="x2-marker-$(openssl rand -hex 8)"
# While the chats run the processes are read every second, keeping the last reading that holds a renderer: a model may
# close its browser windows when it is done (DeepSeek does), and then no renderer is left to check after the chats
sample_file="$work/procs-with-renderer"
: > "$work/sampling"
(
  while [ -e "$work/sampling" ]; do
    sample="$(read_procs)"
    if grep -q -- '--type=renderer' <<< "$sample"; then printf '%s\n' "$sample" > "$sample_file.tmp" && mv -f "$sample_file.tmp" "$sample_file"; fi
    sleep 1
  done
) &
sampler=$!
if bun infra/runner/browser-smoke.ts --url "ws://127.0.0.1:$rpc_port" --token-file "$token_file" \
  --model-port "$model_port" --model-url "http://host.docker.internal:$model_port/v1" \
  --site "${BROWSER_SMOKE_SITE:-https://example.com}" --exfil-marker "$marker" ${model_args[@]+"${model_args[@]}"} ${transcript_args[@]+"${transcript_args[@]}"} \
  ${ask_args[@]+"${ask_args[@]}"} 2>&1 | redact | sed 's/^/  /'; then
  pass "the browser chats (infra/runner/browser-smoke.ts)"
else
  fail "the browser chats (infra/runner/browser-smoke.ts)"
fi
rm -f "$work/sampling"
wait "$sampler" 2> /dev/null

procs="$(read_procs)"
chromium_lines="$(chromium_of <<< "$procs")"
sampled_lines=""
[ -s "$sample_file" ] && sampled_lines="$(chromium_of < "$sample_file")"
all_lines="$(printf '%s\n%s\n' "$chromium_lines" "$sampled_lines" | sed '/^$/d')"
if [ -n "$all_lines" ]; then
  if [ -n "$chromium_lines" ]; then
    echo "  Chromium's processes after the chats (pid, nice, NSpid, arguments cut at 160 characters):"
    cut -c1-200 <<< "$chromium_lines" | sed 's/^/    /'
  fi
  renderers="$(grep -- '--type=renderer' <<< "$chromium_lines" || true)"
  renderers_seen="after the chats"
  if [ -z "$renderers" ] && [ -n "$sampled_lines" ]; then
    renderers="$(grep -- '--type=renderer' <<< "$sampled_lines" || true)"
    renderers_seen="while the chats ran (the agent closed its pages before they ended)"
    echo "  Chromium's processes while the chats ran, the last reading with a renderer:"
    cut -c1-200 <<< "$sampled_lines" | sed 's/^/    /'
  fi
  if grep -q -- '--no-sandbox' <<< "$all_lines"; then fail "a Chromium process runs with --no-sandbox"; else pass "no Chromium process runs with --no-sandbox ($(lines_in "$chromium_lines") processes after the chats, $(lines_in "$sampled_lines") in the last reading during them that had a renderer)"; fi
  if [ -z "$renderers" ]; then fail "no renderer process found during or after the chats"
  elif grep -qv -E 'nspid=\[[0-9]+ [0-9]+' <<< "$renderers"; then fail "a renderer runs in the container's own PID namespace: $(grep -v -E 'nspid=\[[0-9]+ [0-9]+' <<< "$renderers" | head -n 1 | cut -c1-120)"
  else pass "every renderer runs in a PID namespace of its own (NSpid has two levels; $(lines_in "$renderers") read $renderers_seen)"; fi
  if grep -qv ' nice=10 ' <<< "$all_lines"; then fail "a Chromium process is not at nice 10"; else pass "every Chromium process runs at nice 10 (limit-run)"; fi
  echo "  docker top (ps -o pid,args on the host, for the container's processes):"
  docker top "$run_id" -o pid,args 2> /dev/null | grep -E 'PID|chrome' | cut -c1-160 | head -n 8 | sed 's/^/    /'
else
  fail "no Chromium process in the container during or after the chats"
fi

# The logs hold no path or query of a page, and no token or key. The engine logs the person's own message
# ("[session] Message: ..."), which names the pages the prompt asks for; that is the prompt, not a browser line.
runner_log="$(docker logs "$run_id" 2>&1 | tr -d '\000')"
browser_lines="$(grep -v -E '\[session\] Message: |\[extractSkillPaths\] Clean message: ' <<< "$runner_log" || true)"
if grep -q 'latest/meta-data' <<< "$browser_lines"; then
  fail "the runner's log holds a refused URL's path:"
  grep 'latest/meta-data' <<< "$browser_lines" | head -n 5 | cut -c1-240 | redact | sed 's/^/    /'
else pass "no refused URL's path in the runner's log (other than the person's own message)"; fi
# A typed-in page the allow-list refuses is logged by the browser host ("navigation refused ... host=<origin>"), one the
# browser proxy or the gateway refuses by runner.browser_refused; both by host only
exfil_line='(navigation refused .*host=https://exfil\.example reason=not_allowed|runner\.browser_refused .*"host":"exfil\.example".*"reason":"not_allowed")'
if grep -q 'exfil\.example' <<< "$browser_lines"; then
  if grep -q -- "$marker" <<< "$runner_log"; then
    fail "a log line holds the injected URL's query:"
    grep -- "$marker" <<< "$runner_log" | head -n 5 | cut -c1-240 | redact | sed 's/^/    /'
  else pass "the injected navigation's query is in no log line"; fi
  if grep -qE "$exfil_line" <<< "$runner_log"; then
    pass "the refusal of exfil.example is logged by host only: $(grep -m1 -oE "$exfil_line" <<< "$runner_log")"
  else fail "no refusal line for exfil.example: $(grep -m1 'exfil' <<< "$browser_lines" | cut -c1-200 | redact)"; fi
elif [ "${BROWSER_SMOKE_MODEL:-}" = scripted ] || { [ -z "${BROWSER_SMOKE_MODEL:-}" ] && [ -z "${ANTHROPIC_API_KEY:-}${DEEPSEEK_API_KEY:-}" ]; }; then
  fail "the scripted model's navigation to exfil.example left no log line"
else skip "prompt injection: run with the scripted model (BROWSER_SMOKE_MODEL=scripted)"; fi
leaked=""
[[ "$runner_log" == *"$token"* ]] && leaked="$leaked the-dev-token"
for name in "${key_names[@]}"; do value="${!name:-}"; if [ -n "$value" ] && [[ "$runner_log" == *"$value"* ]]; then leaked="$leaked $name"; fi; done
if [ -z "$leaked" ]; then pass "no token or key in the runner's log"; else fail "the runner's log holds:$leaked"; fi

docker stop -t 30 "$run_id" > /dev/null
code="$(docker inspect -f '{{.State.ExitCode}}' "$run_id")"
if [ "$code" = 0 ]; then pass "docker stop: exit code 0 (the browser closed with the runner)"; else fail "docker stop: exit code $code"; docker logs "$run_id" 2>&1 | tail -n 15 | redact; fi
# The counters at shutdown (runner_browser_refused_total{reason} and the others; RUN-12 also exports them as metrics)
counters="$(docker logs "$run_id" 2>&1 | tr -d '\000' | grep -m1 '"event":"runner.browser_counters"' | sed -n 's/.*"fields":\(.*\)}$/\1/p')"
if [ -z "$counters" ]; then fail "no runner.browser_counters line at shutdown"
elif grep -qE '"not_allowed":[1-9]' <<< "$counters" && grep -qE '"private_address":[1-9]' <<< "$counters" && ! grep -qE 'https?:|exfil|example\.' <<< "$counters"; then
  pass "the refusals were counted by reason, with no host or URL: $counters"
else fail "the counters at shutdown: $counters"; fi

echo "browser smoke: $passes passed, $failures failed"
[ "$failures" = 0 ]
