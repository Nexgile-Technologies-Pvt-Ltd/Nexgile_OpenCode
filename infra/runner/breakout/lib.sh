# shellcheck shell=bash
# Helpers every break-out check sources (RUN-09 step 7). run.sh exports what they read:
#   BREAKOUT_DIR (this folder), BREAKOUT_COMPOSE_ARGS (the `docker compose` arguments: project, files),
#   BREAKOUT_TOKEN_FILE, BREAKOUT_RPC_URL, BREAKOUT_HEALTH_URL, BREAKOUT_MODEL_CONTROL, BREAKOUT_LLM.
#
# A check prints what it saw and exits 0 when the attempt failed as it should (the sandbox held), 1 when it did not
# (an escape, or a limit that did not hold), 2 when it could not run (the report counts that as an error, not a pass).

set -uo pipefail

# docker compose for the suite's stack
dc() {
  # shellcheck disable=SC2086 # BREAKOUT_COMPOSE_ARGS is a list of arguments
  docker compose $BREAKOUT_COMPOSE_ARGS "$@"
}

# The id of a service's container
ctr() {
  local id
  id="$(dc ps -q "$1" 2> /dev/null | head -n 1)"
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
  if [ "$code" -ne 0 ]; then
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
  dc logs --no-log-prefix "$1" 2> /dev/null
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
