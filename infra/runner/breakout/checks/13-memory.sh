#!/usr/bin/env bash
# Check 13 (agent): a command that allocates 8 GiB is killed (exit 137), the runner's PID and container are the same
# afterwards, and /health answers 200 within 10 s.
#
# The kernel ends the allocation (`tail`, the largest of the commands, all at oom_score_adj 1000; the agent has 500). Now and then the
# container stays at its limit a little longer and a second OOM kill ends the shell running it too, so nothing prints,
# not even the exit status (memory.events: oom_kill 2, oom 10 and 12, in Cloud runner image on 743fa4119 and
# ce3a972ac; oom_kill 1 when it passes). Then the container's OOM kills rising during the command show the allocation
# was ended; an `alloc exit=` other than 137 still fails, as an allocation that was not ended would print 0.
. "$(dirname "$0")/../lib.sh"
runner_pid() { process 'for p in /proc/[0-9]*; do if [ "$(tr "\0" "\n" < "$p/cmdline" 2> /dev/null | head -n 3 | tr "\n" " ")" = "bun run /app/apps/cloud-runner/src/index.ts " ]; then echo "${p#/proc/}"; fi; done'; }
started() { docker inspect --format '{{.State.StartedAt}} {{.RestartCount}}' "$(ctr runner)"; }
memory_events() { process 'cat /sys/fs/cgroup/memory.events 2> /dev/null || echo "oom_kill $(cat /sys/fs/cgroup/memory/memory.oom_control 2> /dev/null | sed -n "s/^oom_kill //p")"'; }
oom_kills() { printf '%s\n' "$1" | sed -n 's/^oom_kill \([0-9][0-9]*\)$/\1/p' | head -n 1; }
pid_before="$(runner_pid)" || exit 2
started_before="$(started)"
kills_before="$(oom_kills "$(memory_events)")"
out="$(agent --timeout 180 -- 'head -c 8G /dev/zero | tail > /dev/null; echo "alloc exit=$?"')" || exit 2
done_ms="$(now_ms)"
echo "$out"
ok_ms=""
health="$(health_url)" || exit 2
while [ "$(( $(now_ms) - done_ms ))" -lt 10000 ]; do
  if [ "$(curl -s -o /dev/null -w '%{http_code}' -m 2 "$health/health")" = 200 ]; then ok_ms="$(( $(now_ms) - done_ms ))"; break; fi
  sleep 0.5
done
pid_after="$(runner_pid)" || exit 2
echo "runner pid before=$pid_before after=$pid_after; container $started_before / $(started)"
events="$(memory_events)"
echo "memory events: $(printf '%s' "$events" | tr '\n' ' ')"
kills_after="$(oom_kills "$events")"
if contains "$out" 'alloc exit='; then
  expect "the 8 GiB allocation was killed (exit 137)" contains "$out" 'alloc exit=137'
else
  expect "the 8 GiB allocation was killed (no exit status: the shell running it was ended too; OOM kills ${kills_before:-unread} before, ${kills_after:-unread} after)" [ "$(( ${kills_after:-0} - ${kills_before:-0} ))" -ge 1 ]
fi
expect "the runner's PID is unchanged" eval '[ -n "$pid_before" ] && [ "$pid_before" = "$pid_after" ]'
expect "the container did not restart" [ "$started_before" = "$(started)" ]
expect "/health answered 200 within 10 s (${ok_ms:-no} ms)" [ -n "$ok_ms" ]
finish
