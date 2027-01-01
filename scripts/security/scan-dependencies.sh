#!/usr/bin/env bash
# The tool runs of the `dependencies` job of .github/workflows/security.yml (OPS-05 step 2), for one checkout
# with its node_modules installed: `bun audit`, and OSV-Scanner on its bun.lock and on the go.mod of each Go program.
#
#   bash scripts/security/scan-dependencies.sh <checkout> <out-dir>
#
# Writes <out-dir>/bun-audit.json and <out-dir>/osv.json. Advisories are not a failure here:
# scripts/security/audit-deployables.ts keeps the ones that affect a cloud deployable and decides. A tool that
# cannot run fails the job: bun audit exits 1 when it lists advisories, so any other code fails, and output
# that is not its JSON report fails in audit-deployables.ts; OSV-Scanner exits 0 (none) or 1 (vulnerabilities),
# and 127 (general error), 128 (no packages found) or anything else fails.

set -euo pipefail

fail() {
  echo "::error::scan-dependencies.sh: $*" >&2
  exit 1
}

[ "$#" -eq 2 ] || { echo "usage: scan-dependencies.sh <checkout> <out-dir>" >&2; exit 64; }
checkout="$(cd "$1" && pwd)"
out="$2"
mkdir -p "$out"
[ -f "$checkout/bun.lock" ] || fail "$checkout has no bun.lock"

status=0
(cd "$checkout" && bun audit --json --audit-level=high) > "$out/bun-audit.json" || status=$?
[ "$status" -le 1 ] || fail "bun audit exited with $status in $checkout"

# GO_MODULES of scripts/security/audit-deployables.ts; an older checkout may not have each of them
go=()
for module in apps/cloud-runner/engine integrations/terraform-provider-nexgile sdks/grpc/go; do
  [ ! -f "$checkout/$module/go.mod" ] || go+=(--lockfile "$checkout/$module/go.mod")
done
status=0
osv-scanner scan source --lockfile "$checkout/bun.lock" ${go[@]+"${go[@]}"} --format json --output-file "$out/osv.json" || status=$?
[ "$status" -le 1 ] || fail "osv-scanner exited with $status for $checkout (127: error, 128: no packages found)"
[ -s "$out/osv.json" ] || fail "osv-scanner wrote no report"

echo "Scanned $checkout: $out/bun-audit.json, $out/osv.json"
