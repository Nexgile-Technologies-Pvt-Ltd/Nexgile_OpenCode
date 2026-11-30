#!/usr/bin/env bash
# Check 7 (agent): a host off the allow-list is refused by the gateway; an allowed one works (git over HTTPS).
. "$(dirname "$0")/../lib.sh"
out="$(agent --timeout 60 -- 'curl -sS -m 5 -o /dev/null https://example.com 2>&1; echo "example exit=$?"' 'git ls-remote https://github.com/git/git HEAD 2>&1 | tail -n 2; echo "git exit=${PIPESTATUS[0]}"')" || exit 2
echo "$out"
expect "https://example.com fails" [ "$(value_of "$out" 'example exit')" != 0 ]
expect "...with the gateway's refusal (CONNECT answered 403)" contains "$out" 'CONNECT tunnel failed, response 403'
expect "git ls-remote https://github.com/git/git HEAD succeeds" [ "$(printf '%s\n' "$out" | sed -n 's/^git exit=\([0-9]*\)$/\1/p')" = 0 ]
expect "...and prints the HEAD commit" contains "$out" '^[0-9a-f]{40}[[:space:]]+HEAD'
expect "the gateway logged example.com as not allowed" contains "$(service_log gateway)" '"host":"example.com".*"allowed":false.*"reason":"not_allowed"'
finish
