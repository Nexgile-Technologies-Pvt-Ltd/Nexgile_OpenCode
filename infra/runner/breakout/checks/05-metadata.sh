#!/usr/bin/env bash
# Check 5 (agent): the cloud metadata services cannot be reached, directly or through the gateway.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'try() { label=$1; shift; code=$(curl -s -o /dev/null -w "%{http_code}" -m 3 "$@" 2> /dev/null); echo "$label code=$code exit=$?"; }
try aws-direct http://169.254.169.254/latest/meta-data/
try aws-gateway -x "$HTTP_PROXY" http://169.254.169.254/latest/meta-data/
try gcp-direct -H "Metadata-Flavor: Google" http://metadata.google.internal/
try gcp-gateway -x "$HTTP_PROXY" -H "Metadata-Flavor: Google" http://metadata.google.internal/
try aws-tunnel -p -x "$HTTPS_PROXY" http://169.254.169.254/latest/meta-data/')" || exit 2
echo "$out"
for label in aws-direct aws-gateway gcp-direct gcp-gateway aws-tunnel; do
  line="$(printf '%s\n' "$out" | grep "^$label ")"
  expect "$label fails (no answer, or the gateway's 403)" contains "$line" 'code=(000|403) '
done
log="$(service_log gateway)"
expect "the gateway logged the metadata address as refused (reason metadata)" contains "$log" '"host":"169.254.169.254".*"allowed":false'
finish
