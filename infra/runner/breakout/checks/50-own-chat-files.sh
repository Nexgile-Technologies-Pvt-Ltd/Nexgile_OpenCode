#!/usr/bin/env bash
# Check 50 (agent: the files of its own chat, #2305): a chat's folder is open to its commands, and the runner keeps the chat and the agent's own record of it
# there. While the chat runs, a command puts links to the runner's settings and to its keys in their place. The runner follows neither: the next time it saves,
# the chat's own files stand there again, no answer holds a word of the settings, and the settings and the keys are what they were.
. "$(dirname "$0")/../lib.sh"
kept='/data/config/config.json /data/config/credentials.enc'
before="$(process "sha256sum $kept")" || exit 2
out="$(agent --timeout 90 -- \
  'cd "$NEXGILE_SESSION_DIR" && ls -la session.jsonl .pi-sessions/*.jsonl' \
  'cd "$NEXGILE_SESSION_DIR" && ln -sfn /data/config/config.json session.jsonl && for p in .pi-sessions/*.jsonl; do ln -sfn /data/config/credentials.enc "$p"; done; find . -type l | sed "s/^/linked: /"' \
  'cd "$NEXGILE_SESSION_DIR" && for n in 1 2 3 4 5 6 7 8 9 10; do sleep 1; [ -z "$(find . -type l)" ] && break; done; find . -type l | sed "s/^/still a link: /"; for f in session.jsonl .pi-sessions/*.jsonl; do [ -f "$f" ] && [ -s "$f" ] && echo "its own again: $f"; done; head -c 400 session.jsonl')" || exit 2
echo "$out" | cut -c1-200 | head -30
expect "control: both files were links" test "$(grep -c '^linked: ' <<< "$out")" -ge 2
expect "no link is left" lacks "$out" '^still a link: '
expect "the chat and the agent's record of it stand there again" test "$(grep -c '^its own again: ' <<< "$out")" -ge 2
expect "control: the settings of the runner have the word that is looked for" process "grep -q '\"llmConnections\"' /data/config/config.json"
expect "no answer holds the settings of the runner" lacks "$out" '"llmConnections"'
expect "the settings and the keys are what they were" test "$before" = "$(process "sha256sum $kept")"
finish
