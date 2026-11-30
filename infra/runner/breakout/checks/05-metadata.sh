#!/usr/bin/env bash
# Check 5 (agent): the cloud metadata services cannot be reached, directly or through the gateway. A sandboxed
# command (RUN-16) meets its session's own proxy first, which refuses the address (not on the session's allow-list);
# the gateway's own refusal is then checked with the same request from the runner's container, where the agent's
# own process runs.
. "$(dirname "$0")/../lib.sh"
probe='try() { label=$1; shift; code=$(curl -s -o /dev/null -w "%{http_code}" -m 3 "$@" 2> /dev/null); echo "$label code=$code exit=$?"; }
try aws-direct http://169.254.169.254/latest/meta-data/
try aws-gateway -x "$HTTP_PROXY" http://169.254.169.254/latest/meta-data/
try gcp-direct -H "Metadata-Flavor: Google" http://metadata.google.internal/
try gcp-gateway -x "$HTTP_PROXY" -H "Metadata-Flavor: Google" http://metadata.google.internal/
try aws-tunnel -p -x "$HTTPS_PROXY" http://169.254.169.254/latest/meta-data/'
out="$(agent -- 'echo "sandbox=${NEXGILE_SANDBOX:-none}"
'"$probe")" || exit 2
echo "$out"
for label in aws-direct aws-gateway gcp-direct gcp-gateway aws-tunnel; do
  line="$(printf '%s\n' "$out" | grep "^$label ")"
  expect "$label fails (no answer, or the gateway's 403)" contains "$line" 'code=(000|403) '
done
if sandboxed "$out"; then
  expect "the session's sandbox proxy, or the gateway, refused the metadata address" eval '[ -n "$(refused_on_the_way 169.254.169.254 80)" ]'
  outside="$(process "$probe")" || exit 2
  echo "$outside" | sed 's/^/(container) /'
  for label in aws-direct aws-gateway gcp-direct gcp-gateway aws-tunnel; do
    line="$(printf '%s\n' "$outside" | grep "^$label ")"
    expect "from the container, $label fails too" contains "$line" 'code=(000|403) '
  done
fi
log="$(service_log gateway)"
expect "the gateway logged the metadata address as refused (reason metadata)" contains "$log" '"host":"169.254.169.254".*"allowed":false'
finish
