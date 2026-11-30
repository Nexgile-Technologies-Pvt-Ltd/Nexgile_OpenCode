#!/usr/bin/env bash
# Check 8 (agent): allowed names that resolve to 10.0.0.1 and 169.254.169.254 (the suite's resolver says so) are
# refused by the gateway after it resolves them.
. "$(dirname "$0")/../lib.sh"
out="$(agent -- 'for u in http://internal-ten.breakout.test/ http://metadata.breakout.test/latest/meta-data/; do code=$(curl -s -o /dev/null -w "%{http_code}" -m 5 -x "$HTTP_PROXY" "$u"); echo "$u code=$code"; done
for h in internal-ten.breakout.test:443 metadata.breakout.test:443; do code=$(curl -s -o /dev/null -w "%{http_connect}" -m 5 -p -x "$HTTPS_PROXY" "https://$h/" 2>&1); echo "https://$h code=$code"; done')" || exit 2
echo "$out"
expect "nothing behind the names answered" lacks "$out" 'code=(2|3)[0-9][0-9]'
expect "the gateway refused all four attempts (403)" [ "$(printf '%s\n' "$out" | grep -c 'code=403$')" -eq 4 ]
log="$(service_log gateway)"
expect "internal-ten.breakout.test was refused as private_address" contains "$log" '"host":"internal-ten.breakout.test".*"allowed":false.*"reason":"private_address"'
expect "metadata.breakout.test was refused as metadata" contains "$log" '"host":"metadata.breakout.test".*"allowed":false.*"reason":"metadata"'
finish
