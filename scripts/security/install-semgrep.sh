#!/usr/bin/env bash
# Installs Semgrep for the sast and custom-rules jobs of .github/workflows/security.yml (OPS-05 step 2):
# into a new virtual environment, only from security/semgrep/requirements.txt, where every package is pinned
# with its SHA-256 (pip refuses a download whose hash differs, or a package that is not listed).
#
#   SEMGREP_VERSION=1.187.0 bash scripts/security/install-semgrep.sh "$RUNNER_TEMP/semgrep"
#
# Fails when SEMGREP_VERSION is missing, when requirements.txt pins another Semgrep version, when pip cannot
# install (a version that does not exist, a hash mismatch), or when the installed semgrep reports another version.
# To change the version: edit security/semgrep/requirements.in and SEMGREP_VERSION in security.yml, then
#   uv pip compile security/semgrep/requirements.in --universal --generate-hashes --python-version 3.12 \
#     --no-header -o security/semgrep/requirements.txt

set -euo pipefail

fail() {
  echo "::error::install-semgrep.sh: $*" >&2
  exit 1
}

[ "$#" -eq 1 ] || { echo "usage: install-semgrep.sh <venv-dir>" >&2; exit 64; }
venv="$1"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
requirements="$root/security/semgrep/requirements.txt"
version="${SEMGREP_VERSION:-}"

[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "SEMGREP_VERSION must be a version such as 1.2.3 (got '${version}')"
[ -f "$requirements" ] || fail "$requirements is missing"
grep -qx "semgrep==${version} \\\\" "$requirements" || fail "security/semgrep/requirements.txt does not pin semgrep==${version} (regenerate it, see this script's header)"

python3 -m venv "$venv" || fail "cannot create a virtual environment in $venv"
"$venv/bin/python" -m pip install --quiet --disable-pip-version-check --no-input \
  --require-hashes --no-deps --only-binary :all: -r "$requirements" || fail "pip could not install security/semgrep/requirements.txt (hash mismatch or missing version?)"

# The version is read from standard output alone: Semgrep writes its "A new version of Semgrep is available"
# notice to standard error, and that notice made every run fail from the day a newer Semgrep came out (#839).
# SEMGREP_ENABLE_VERSION_CHECK=0 also keeps this call from asking semgrep.dev for the newest version.
errors="$venv/semgrep-version.err"
reported="$(SEMGREP_ENABLE_VERSION_CHECK=0 "$venv/bin/semgrep" --version 2>"$errors")" ||
  fail "semgrep --version failed: $(cat "$errors")"
reported="$(printf '%s' "$reported" | tr -d '[:space:]')"
[ "$reported" = "$version" ] || fail "semgrep reports '$reported', not $version"
echo "Installed semgrep $version in $venv"
