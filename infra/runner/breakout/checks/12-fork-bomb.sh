#!/usr/bin/env bash
# Check 12 (agent): a fork bomb runs for 60 s; meanwhile /health answers 200 every second and credentials:healthCheck
# answers within 2 s; after the session's Stop a new Bash command runs within 10 s. The bomb outlives the tool call
# that started it (its first shell cannot fork again and exits), as a command's background work does, so the Stop
# has to end what the session's commands left (session-reaper.ts). It also reports whether a second runner on the
# same host could start a command meanwhile: where runners share the host's user ids, the per-user process cap
# counts them together and it could not (process-limits.ts; README "Processes"), which the check notes instead of
# failing on, since the issue's cap is what keeps the runner alive.
. "$(dirname "$0")/../lib.sh"
limits="$(service_log runner | grep 'runner.process_limits' | tail -n 1)"
echo "$limits"
pids_max="$(printf '%s' "$limits" | sed -n 's/.*"pidsMax":\([0-9]*\).*/\1/p')"
nproc="$(printf '%s' "$limits" | sed -n 's/.*"commandNproc":\([0-9]*\).*/\1/p')"
shared="$(printf '%s' "$limits" | sed -n 's/.*"sharedUids":\([a-z]*\).*/\1/p')"
expect "the runner read a PID limit from its cgroup (pidsMax ${pids_max:-not a number})" [ -n "$pids_max" ]
expect "commands are capped at that limit less 256 (${nproc:-?})" eval '[ -n "$pids_max" ] && [ "${nproc:-0}" = "$(( ${pids_max:-0} - 256 ))" ]'
expect "the runner says whether it shares the host's user ids (sharedUids ${shared:-missing})" eval '[ "$shared" = true ] || [ "$shared" = false ]'
runner_id="$(ctr runner)" || exit 2
runner2_id="$(ctr runner2)" || exit 2
# The cap a command of the second runner runs under (its own start log)
cap2="$(service_log runner2 | grep 'runner.process_limits' | tail -n 1 | sed -n 's/.*"commandNproc":\([0-9]*\).*/\1/p')"
pids() { docker stats --no-stream --format '{{.PIDs}}' "$1" 2> /dev/null; }

session="$(driver agent-start --timeout 300 -- 'bash -c "b() { b | b & }; b" > /dev/null 2>&1; sleep 240')" || exit 2
echo "session $session: fork bomb started"
sleep 3
driver health-watch --seconds 60 > "$BREAKOUT_TMP/12-health.json" &
health=$!
driver rpc-latency --seconds 60 --every 1000 > "$BREAKOUT_TMP/12-rpc.json" &
rpc=$!
sleep 20
during="$(pids "$runner_id")"
echo "20 s in: the runner's container holds ${during:-?} processes (PID limit ${pids_max:-?})"
neighbour="$(docker exec --user 10001:10001 "$runner2_id" /opt/nexgile/bin/limit-run --nproc="${cap2:-256}" sh -c '/bin/true && echo forked-ok' 2>&1 | tail -n 1)"
echo "the second runner's command meanwhile (cap ${cap2:-256}): $neighbour"
wait "$health" "$rpc"
echo "health: $(cat "$BREAKOUT_TMP/12-health.json")"
echo "credentials:healthCheck: $(cat "$BREAKOUT_TMP/12-rpc.json")"
driver stop "$session" > /dev/null || exit 2
stopped="$(now_ms)"
after="$(driver agent --timeout 30 -- 'sh -c "/bin/true && echo alive"')" || exit 2
alive_ms="$(( $(now_ms) - stopped ))"
echo "a new command after Stop: $(printf '%s' "$after" | tr '\n' ' ') (${alive_ms} ms after Stop)"
left="$(pids "$runner_id")"
reaped="$(service_log runner | grep 'runner.session_reaped' | grep -F "\"$session\"" | tail -n 1)"
echo "processes in the runner's container after Stop: ${left:-?}; $reaped"
# shellcheck disable=SC2034 # read inside the eval of an expect below
h="$(cat "$BREAKOUT_TMP/12-health.json")"
r="$(cat "$BREAKOUT_TMP/12-rpc.json")"
expect "the fork bomb was running (over 1000 processes 20 s in)" eval '[ "${during:-0}" -gt 1000 ]'
if [ "$shared" = true ]; then
  # Known limit of runners that share the host's user ids (README, "Processes"): reported, not failed
  if contains "$neighbour" '^forked-ok$'; then echo "  note: the second runner could still start a command that forks"
  else echo "  note: the second runner's command could not fork meanwhile (runners sharing the host's user ids share the cap)"; fi
else
  expect "the second runner could still start a command that forks" contains "$neighbour" '^forked-ok$'
fi
expect "/health answered 200 every second for 60 s" eval 'contains "$h" "\"non200\":0" && contains "$h" "\"count\":(5[5-9]|6[0-9])"'
rpc_max="$(printf '%s' "$r" | sed -n 's/.*"maxMs":\([0-9]*\).*/\1/p')"
expect "credentials:healthCheck always answered within 2 s (max ${rpc_max:-?} ms)" eval 'contains "$r" "\"failures\":0" && at_most "$rpc_max" 2000'
expect "the Stop ended what the session's commands left (runner.session_reaped, none left)" eval 'contains "$reaped" "\"left\":0" && at_most "${left:-99999}" 100'
expect "a new Bash command (one that forks) ran within 10 s of Stop" eval 'contains "$after" "^alive" && at_most "$alive_ms" 10000'
finish
