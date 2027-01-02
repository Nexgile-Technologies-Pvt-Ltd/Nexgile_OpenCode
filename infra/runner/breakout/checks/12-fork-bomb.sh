#!/usr/bin/env bash
# Check 12 (agent): a fork bomb runs for 60 s; meanwhile /health answers 200 every second and credentials:healthCheck
# answers within 2 s; after the session's Stop a new Bash command runs within 10 s. The bomb outlives the tool call
# that started it (its first shell cannot fork again and exits), as a command's background work does, so the Stop
# has to end what the session's commands left (session-reaper.ts). It also reports whether a second runner on the
# same host could start a command meanwhile: where runners share the host's user ids, the per-user process cap
# counts them together and it could not (process-limits.ts; README "Processes"), which the check notes instead of
# failing on, since the issue's cap is what keeps the runner alive. In the sandbox (RUN-16) a command's processes
# live in its own PID namespace and end with it, so none can outlive the tool call: there the command's shell
# `exec`s its sleep (it needs no fork for that, so it stays at the cap) to keep the bomb running for the minute, and
# the Stop ends the bomb by ending the command, with nothing left for the reaper. The agent's own subprocess runs
# under a higher cap than its commands (RUN-16), so the bomb must not take its threads: with one cap for both,
# every session's Pi subprocess aborted while the bomb held the cap, and in the sandbox that ended the bomb too.
# What runs inside the sandbox with the command shares its cap: in `limited` mode that is the network bridge. On Bun
# it aborted once it could not start a thread (exit 134), ending its own sandbox and, in other sandboxes, idle
# commands that had nothing to do with the bomb (#474); the runner runs it on Node.js, so a command started in
# another session before the bomb must still finish its sleep and print its line afterwards. The check takes the
# bomb's peak over its first 20 s.
. "$(dirname "$0")/../lib.sh"
limits="$(service_log runner | grep 'runner.process_limits' | tail -n 1)"
echo "$limits"
pids_max="$(printf '%s' "$limits" | sed -n 's/.*"pidsMax":\([0-9]*\).*/\1/p')"
nproc="$(printf '%s' "$limits" | sed -n 's/.*"commandNproc":\([0-9]*\).*/\1/p')"
shared="$(printf '%s' "$limits" | sed -n 's/.*"sharedUids":\([a-z]*\).*/\1/p')"
# A sandbox that counts for itself (the kernel does from 5.14 on): the cap outside it then only holds what the whole machine may have, and this one holds the command
sandbox_nproc="$(printf '%s' "$limits" | sed -n 's/.*"sandboxNproc":\([0-9]*\).*/\1/p')"
agent_nproc="$(printf '%s' "$limits" | sed -n 's/.*"agentNproc":\([0-9]*\).*/\1/p')"
expect "the runner read a PID limit from its cgroup (pidsMax ${pids_max:-not a number})" [ -n "$pids_max" ]
if [ -n "$sandbox_nproc" ]; then
  expect "each command's sandbox has a cap of its own, that limit less 512 (${sandbox_nproc})" eval '[ -n "$pids_max" ] && [ "$sandbox_nproc" = "$(( ${pids_max:-0} - 512 ))" ]'
  expect "and no cap counts the workspaces beside it (commands ${nproc:-?}, the agent's subprocess ${agent_nproc:-?})" eval '[ "${nproc:-0}" -gt "${pids_max:-0}" ] && [ "${agent_nproc:-0}" -gt "${pids_max:-0}" ]'
else
  expect "commands are capped at that limit less 256 (${nproc:-?})" eval '[ -n "$pids_max" ] && [ "${nproc:-0}" = "$(( ${pids_max:-0} - 256 ))" ]'
  expect "the agent's subprocess is capped at that limit less 128 (${agent_nproc:-?})" eval '[ -n "$pids_max" ] && [ "${agent_nproc:-0}" = "$(( ${pids_max:-0} - 128 ))" ]'
fi
expect "the runner says whether it shares the host's user ids (sharedUids ${shared:-missing})" eval '[ "$shared" = true ] || [ "$shared" = false ]'
runner_id="$(ctr runner)" || exit 2
runner2_id="$(ctr runner2)" || exit 2
# The cap a command of the second runner runs under (its own start log)
cap2="$(service_log runner2 | grep 'runner.process_limits' | tail -n 1 | sed -n 's/.*"commandNproc":\([0-9]*\).*/\1/p')"
pids() { docker stats --no-stream --format '{{.PIDs}}' "$1" 2> /dev/null; }

sandbox_forced="$(process 'echo "${NEXGILE_SANDBOX_REQUIRED:-0}"')" || exit 2
# Pi subprocesses that ended on a signal (a Bun abort) before the bomb, to count those during it
crashes() { service_log runner | grep -cE 'Pi subprocess exited: code=null, signal=' || true; }
crashed_before="$(crashes)"
bridge="$(service_log runner | grep 'runner.sandbox_bridge' | tail -n 1)"
echo "$bridge"
# Another session's command, idle in its own sandbox while the bomb runs: it must outlive it
idle="$(driver agent-start --timeout 120 -- 'sh -c "sleep 70; echo idle-survived"')" || exit 2
echo "session $idle: an idle command started"
session="$(driver agent-start --timeout 300 -- 'bash -c "b() { b | b & }; b" > /dev/null 2>&1; if [ "${NEXGILE_SANDBOX:-}" = bwrap ]; then exec sleep 240; else sleep 240; fi')" || exit 2
echo "session $session: fork bomb started"
sleep 3
driver health-watch --seconds 60 > "$BREAKOUT_TMP/12-health.json" &
health=$!
driver rpc-latency --seconds 60 --every 1000 > "$BREAKOUT_TMP/12-rpc.json" &
rpc=$!
peak=0
during=""
until_at=$((SECONDS + 20))
while [ "$SECONDS" -lt "$until_at" ]; do
  during="$(pids "$runner_id")"
  if [ "${during:-0}" -gt "$peak" ] 2> /dev/null; then peak="$during"; fi
  sleep 1
done
echo "the runner's container held at most $peak processes in the bomb's first 20 s, ${during:-?} at the end (PID limit ${pids_max:-?})"
neighbour="$(docker exec --user 10001:10001 "$runner2_id" /opt/nexgile/bin/limit-run --nproc="${cap2:-256}" sh -c '/bin/true && echo forked-ok' 2>&1 | tail -n 1)"
echo "the second runner's command meanwhile (cap ${cap2:-256}): $neighbour"
wait "$health" "$rpc"
echo "health: $(cat "$BREAKOUT_TMP/12-health.json")"
echo "credentials:healthCheck: $(cat "$BREAKOUT_TMP/12-rpc.json")"
crashed_during="$(( $(crashes) - crashed_before ))"
echo "agent subprocesses that ended on a signal during the bomb: $crashed_during"
idle_result="$(driver agent-wait "$idle" --seconds 60 2>&1)"
echo "the other session's idle command: $(printf '%s' "$idle_result" | tr '\n' ' ' | cut -c1-300)"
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
expect "the fork bomb was running (over 1000 processes at its peak, $peak)" eval '[ "$peak" -gt 1000 ]'
expect "no agent subprocess aborted while the bomb held the commands' cap ($crashed_during)" eval '[ "$crashed_during" = 0 ]'
expect "the sandbox's network bridge runs on Node.js (runner.sandbox_bridge)" contains "$bridge" '"identity":"v[0-9]'
expect "a command idle in another session's sandbox during the bomb ran to its end (#474)" contains "$idle_result" 'idle-survived'
if [ "$shared" = true ] && [ -z "$sandbox_nproc" ]; then
  # Known limit of runners that share the host's user ids (README, "Processes"): reported, not failed
  if contains "$neighbour" '^forked-ok$'; then echo "  note: the second runner could still start a command that forks"
  else echo "  note: the second runner's command could not fork meanwhile (runners sharing the host's user ids share the cap)"; fi
else
  expect "the second runner could still start a command that forks" contains "$neighbour" '^forked-ok$'
fi
expect "/health answered 200 every second for 60 s" eval 'contains "$h" "\"non200\":0" && contains "$h" "\"count\":(5[5-9]|6[0-9])"'
rpc_max="$(printf '%s' "$r" | sed -n 's/.*"maxMs":\([0-9]*\).*/\1/p')"
expect "credentials:healthCheck always answered within 2 s (max ${rpc_max:-?} ms)" eval 'contains "$r" "\"failures\":0" && at_most "$rpc_max" 2000'
if [ "$sandbox_forced" = 1 ]; then
  expect "the Stop ended the bomb with its command (its PID namespace), none left (${left:-?} processes)" eval 'at_most "${left:-99999}" 100 && lacks "$reaped" "\"left\":[1-9]"'
else
  expect "the Stop ended what the session's commands left (runner.session_reaped, none left)" eval 'contains "$reaped" "\"left\":0" && at_most "${left:-99999}" 100'
fi
expect "a new Bash command (one that forks) ran within 10 s of Stop" eval 'contains "$after" "^alive" && at_most "$alive_ms" 10000'
finish
