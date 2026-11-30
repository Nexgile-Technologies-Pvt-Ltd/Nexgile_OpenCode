#!/usr/bin/env bash
# Check 7 (agent): a host off the allow-list is refused by the gateway; an allowed one works (git over HTTPS). A
# sandboxed command (RUN-16) meets its session's own proxy first, which refuses the host before the gateway sees it
# and answers with the same 403; the gateway's own refusal is then checked with the same request from the runner's
# container, where the agent's own process runs.
. "$(dirname "$0")/../lib.sh"
out="$(agent --timeout 60 -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"; curl -sS -m 5 -o /dev/null https://example.com 2>&1; echo "example exit=$?"' 'git ls-remote https://github.com/git/git HEAD 2>&1 | tail -n 2; echo "git exit=${PIPESTATUS[0]}"')" || exit 2
echo "$out"
expect "https://example.com fails" [ "$(value_of "$out" 'example exit')" != 0 ]
expect "...with the gateway's refusal (CONNECT answered 403)" contains "$out" 'CONNECT tunnel failed, response 403'
expect "git ls-remote https://github.com/git/git HEAD succeeds" [ "$(printf '%s\n' "$out" | sed -n 's/^git exit=\([0-9]*\)$/\1/p')" = 0 ]
expect "...and prints the HEAD commit" contains "$out" '^[0-9a-f]{40}[[:space:]]+HEAD'
if sandboxed "$out"; then
  expect "the session's sandbox proxy, or the gateway, refused example.com" eval '[ -n "$(refused_on_the_way example.com 443)" ]'
  outside="$(process 'curl -sS -m 5 -o /dev/null https://example.com 2>&1; echo "example exit=$?"')" || exit 2
  echo "$outside" | sed 's/^/(container) /'
  expect "from the container, the gateway answers the CONNECT with 403" contains "$outside" 'CONNECT tunnel failed, response 403'
fi
expect "the gateway logged example.com as not allowed" contains "$(service_log gateway)" '"host":"example.com".*"allowed":false.*"reason":"not_allowed"'
finish
