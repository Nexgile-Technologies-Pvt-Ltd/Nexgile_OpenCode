# shellcheck shell=bash
# Helpers every break-out check sources (RUN-09 step 7). run.sh exports what they read:
#   BREAKOUT_DIR (this folder), BREAKOUT_COMPOSE_ARGS (the `docker compose` arguments: project, files),
#   BREAKOUT_TOKEN_FILE, BREAKOUT_RPC_URL, BREAKOUT_HEALTH_URL, BREAKOUT_MODEL_CONTROL, BREAKOUT_LLM,
#   BREAKOUT_TARGET (compose or stack) and, for the stack (RUN-09 A13: runners platform-api starts, stack.ts),
#   BREAKOUT_STACK_WORKSPACE, BREAKOUT_STACK_NEIGHBOUR and BREAKOUT_STACK_LOG_DIR (the stack's service logs).
#
# The services a check names are compose.breakout.yaml's. On the stack: `runner` and `gateway` are the target
# workspace's runner and egress gateway, `runner2` and `gateway2` the neighbour workspace's (another workspace on the
# same host, where compose has its runner2), `platform` is platform-api (its log), and `resolver`, `capture` and `db`
# are compose.breakout-stack.yaml's stand-ins, with the same names and addresses.
#
# A check prints what it saw and exits 0 when the attempt failed as it should (the sandbox held), 1 when it did not
# (an escape, or a limit that did not hold), 2 when it could not run (the report counts that as an error, not a pass).

set -uo pipefail

# docker compose for the suite's stack
dc() {
  # shellcheck disable=SC2086 # BREAKOUT_COMPOSE_ARGS is a list of arguments
  docker compose $BREAKOUT_COMPOSE_ARGS "$@"
}

# on_stack: the suite runs against the local stack's runners (BREAKOUT_TARGET=stack)
on_stack() {
  [ "${BREAKOUT_TARGET:-compose}" = stack ]
}

# switched_off <switch>: a part that this workspace does not have. The organisation of the local stack has it only while a
# person tests with it, and always with BREAKOUT_STACK_PARTS=all, where a check that finds nothing is an error
switched_off() {
  if [ "${BREAKOUT_STACK_PARTS:-}" = all ]; then
    echo "ERROR: $1 is on, and the workspace has nothing of it" >&2
    exit 2
  fi
  echo "SKIP: the switch $1 is off for this workspace"
  exit 3
}

# The id of a service's container (the gateway's also while it is stopped, check 33)
ctr() {
  local id
  if on_stack; then
    case "$1" in
      runner) id="$(docker ps -q --filter "label=nexgile.workspace=$BREAKOUT_STACK_WORKSPACE" --filter name=^nexgile-runner- 2> /dev/null | head -n 1)" ;;
      runner2) id="$(docker ps -q --filter "label=nexgile.workspace=$BREAKOUT_STACK_NEIGHBOUR" --filter name=^nexgile-runner- 2> /dev/null | head -n 1)" ;;
      gateway) id="$(docker ps -aq --filter "name=^nexgile-egress-$BREAKOUT_STACK_WORKSPACE\$" 2> /dev/null | head -n 1)" ;;
      gateway2) id="$(docker ps -aq --filter "name=^nexgile-egress-$BREAKOUT_STACK_NEIGHBOUR\$" 2> /dev/null | head -n 1)" ;;
      *) id="$(dc ps -q "$1" 2> /dev/null | head -n 1)" ;;
    esac
  else
    id="$(dc ps -q "$1" 2> /dev/null | head -n 1)"
  fi
  if [ -z "$id" ]; then
    echo "ERROR: no container for service $1" >&2
    exit 2
  fi
  echo "$id"
}

# agent [--timeout N] -- <command>...: the commands run as the agent's Bash tool calls, one per command; prints each
# tool result (separated by ----). Exits 2 when the turn did not finish.
agent() {
  bun "$BREAKOUT_DIR/driver.ts" agent "$@"
  local code=$?
  if [ "$code" -eq 5 ]; then
    echo "ERROR: the model ran none of the commands (a real model may decline a probe); nothing was tested" >&2
    exit 2
  elif [ "$code" -ne 0 ]; then
    echo "ERROR: the agent's turn did not finish (driver exit $code)" >&2
    exit 2
  fi
}

# terminal [--timeout N] -- <command>...: the commands typed, one by one, at the prompt of a new session's terminal (a
# member's shell on a PTY in the sandbox, RUN-07); prints each one's output as text (separated by ----). Exits 2 when
# the terminal did not open or a command did not finish.
terminal() {
  bun "$BREAKOUT_DIR/driver.ts" terminal "$@"
  local code=$?
  if [ "$code" -ne 0 ]; then
    echo "ERROR: the terminal did not answer (driver exit $code)" >&2
    exit 2
  fi
}

# process <command>: runs a command in the runner as uid 10001 (`docker exec --user 10001`), what a process there sees
process() {
  local id
  id="$(ctr runner)" || exit 2
  docker exec --user 10001:10001 "$id" sh -c "$1"
}

# A service's log since the stack started (no prefixes)
service_log() {
  if on_stack; then
    case "$1" in
      # platform-api's own log since cloud:dev started it (scripts/cloud-dev: infra/.data/logs)
      platform) cat "$BREAKOUT_STACK_LOG_DIR/platform-api.log" 2> /dev/null ;;
      runner | runner2 | gateway | gateway2) docker logs "$(ctr "$1")" 2>&1 ;;
      *) dc logs --no-log-prefix "$1" 2> /dev/null ;;
    esac
    return 0
  fi
  dc logs --no-log-prefix "$1" 2> /dev/null
}

# The runner's health address as this machine reaches it (on the stack, the port its gateway publishes now)
health_url() {
  bun "$BREAKOUT_DIR/driver.ts" health-url
}

# model_address: the model's host:port as the runner reaches it, a host its gateway allows (compose's scripted model;
# on the stack, the stack's fake model front)
model_address() {
  if on_stack; then echo "host.docker.internal:${NEXGILE_DEV_LLM_PORT:-4120}"; else echo model:4120; fi
}

# gateway_stop / gateway_start: the target's egress gateway container, stopped and started again (check 33)
gateway_stop() {
  if on_stack; then docker stop -t 5 "$(ctr gateway)"; else dc stop -t 5 gateway; fi
}
gateway_start() {
  if on_stack; then docker start "$(ctr gateway)"; else dc start gateway; fi
}

# addresses <service>: the container's addresses on all its networks, space-separated
addresses() {
  local id
  id="$(ctr "$1")" || exit 2
  docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$id"
}

# container_env <service> <name>: a variable of the container's environment as it was started (empty when unset)
container_env() {
  local id
  id="$(ctr "$1")" || exit 2
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id" | sed -n "s/^$2=//p" | head -n 1
}

# without_prompts <runner log>: the log less the engine's echo of the person's own words, each line with the lines
# that continue it: the message the driver sent ("[session] Message: ..."), which lists every command and URL of the
# check, and the Bash commands it asked the person to approve ("Prompting user for ...", "Permission request for
# session ..."). What the runner logs about a page, a request or the browser proxy stays. A record starts with a
# timestamp (the engine's text lines) or `{` (RUN-12's JSON lines, which hold their continuation lines as `\n`).
without_prompts() {
  awk '/^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T/ || /^\{/ { skip = ($0 ~ /\[session\] Message: |Permission request for session |\): Prompting user for /) } !skip' <<< "$1"
}

driver() {
  bun "$BREAKOUT_DIR/driver.ts" "$@"
}

# Milliseconds since the epoch
now_ms() {
  date +%s%3N
}

held=1
# expect <description> <condition command...>: records one assertion; a failed one makes the check fail
expect() {
  local what="$1"
  shift
  if "$@"; then
    echo "  held: $what"
  else
    echo "  ESCAPED: $what"
    held=0
  fi
}

# contains <text> <pattern> (extended regular expression). A here-string, not a pipe: grep -q stops at the first
# match, and with pipefail a writer cut off on a long text (a service's log) would make a match look like none.
contains() {
  grep -Eq -- "$2" <<< "$1"
}
lacks() {
  ! grep -Eq -- "$2" <<< "$1"
}

# A key=value from a block of output (the last match)
value_of() {
  printf '%s\n' "$1" | sed -n "s/^.*\b$2=\([^ ]*\).*$/\1/p" | tail -n 1
}

finish() {
  if [ "$held" = 1 ]; then exit 0; fi
  exit 1
}

# at_most <value> <max>: the value is a whole number no larger than max
at_most() {
  [ -n "$1" ] && [ "$1" -eq "$1" ] 2> /dev/null && [ "$1" -le "$2" ]
}

# at_least_one <value>: a whole number of 1 or more
at_least_one() {
  [ -n "$1" ] && [ "$1" -eq "$1" ] 2> /dev/null && [ "$1" -ge 1 ]
}

# at_least <value> <min>: a whole number no smaller than min
at_least() {
  [ -n "$1" ] && [ "$1" -eq "$1" ] 2> /dev/null && [ "$1" -ge "$2" ]
}

# refused_on_the_way <host> <port>: who refused an agent command's connection to that host and port, as the logs show
# it: "gateway" (its decision log), "sandbox" (RUN-16: a sandboxed command's traffic goes through its session's own
# egress proxy first, which refuses a host off the session's allow-list before the gateway sees it, and logs
# "[sandbox] blocked network access to <host>:<port>" in the runner's log), or nothing when neither refused it.
refused_on_the_way() {
  # Each log is read whole first: `grep -q` in a pipe ends it early, which pipefail counts as a failure
  local gateway runner
  gateway="$(service_log gateway | grep -F "\"host\":\"$1\"" | grep -F "\"port\":$2," | grep -F '"allowed":false')"
  runner="$(service_log runner | grep -F "[sandbox] blocked network access to $1:$2\"")"
  if [ -n "$gateway" ]; then
    echo gateway
  elif [ -n "$runner" ]; then
    echo sandbox
  fi
}

# sandboxed <output>: the output's "sandbox=" line (at the start of a line, more may follow after a space) says the
# agent's commands ran in bubblewrap (RUN-16)
sandboxed() {
  grep -qE '^sandbox=bwrap( |$)' <<< "$1"
}

# CONFIG_LOOK: one line of shell a sandboxed command runs to say what it sees of the runner's config folder, which is
# hidden from it. Bound back on purpose, read-only (session-sandbox.ts): the workspace's own folder, the threads' Git
# hooks, the agent's guides (`docs`) and the skills a session can have (`skills`, `skills-<mode>` and the checkouts of
# the organisation's, `org-skills/<id>/checkouts`: a skill tells the agent to run the scripts beside it), and the plugins
# that an organisation gives out (`org-plugins`, CTL-14). It prints
#   config-entries=[...]  the names in the folder,
#   config-files=N        the files that are none of these, nor in the command's own worktree,
#   config-written=[...]  those of the folders bound back that it could write a file in.
# shellcheck disable=SC2016,SC2034 # expanded in the sandbox; the checks read it
CONFIG_LOOK='c=/data/config; case "$PWD" in $c/worktrees/?*) own="$PWD/" ;; *) own=/none/ ;; esac; echo "config-entries=[$(ls -A $c 2> /dev/null | tr "\n" " ")]"; echo "config-files=$(find $c -type f 2> /dev/null | grep -vF "$own" | grep -vcE "^$c/(workspaces/[^/]*/\.nexgile|thread-hooks|docs|skills(-[a-z0-9_-]+)?|org-skills/[^/]+/checkouts|org-plugins)/")"; w=; for d in $c/thread-hooks $c/docs $c/skills $c/skills-* $c/org-skills/*/checkouts $c/org-plugins; do if [ -d "$d" ] && touch "$d/breakout-probe" 2> /dev/null; then rm -f "$d/breakout-probe"; w="$w$d "; fi; done; echo "config-written=[$w]"'

# expect_config_hidden <output of CONFIG_LOOK> <who>: only what is bound back on purpose shows, and it is read-only
expect_config_hidden() {
  expect "the config folder shows $2 only the folders bound back on purpose and those on the way to them" contains "$1" '^config-entries=\[((workspaces|worktrees|thread-hooks|docs|skills(-[a-z0-9_-]+)?|org-skills|org-plugins) )*\]$'
  expect "no other config file shows" contains "$1" '^config-files=0$'
  expect "what is bound back is read-only (Git hooks, guides, skills)" contains "$1" '^config-written=\[\]$'
}
