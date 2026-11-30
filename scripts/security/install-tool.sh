#!/usr/bin/env bash
# Installs one scanner of .github/workflows/security.yml at its pinned version, after checking the download
# (OPS-05 step 2, docs/ci.md "Security scans").
#
#   GITLEAKS_VERSION=8.30.1 GITLEAKS_SHA256=<sha256 of the release asset> \
#     bash scripts/security/install-tool.sh gitleaks "$RUNNER_TEMP/bin"
#
# Tools: gitleaks, osv-scanner, trivy (linux x64 release assets from GitHub). The version and the asset's
# SHA-256 come from <TOOL>_VERSION and <TOOL>_SHA256 (OSV_SCANNER_ for osv-scanner), which security.yml
# records. The script exits non-zero, so the job fails, when:
#   - the version or the SHA-256 is missing or malformed;
#   - a download fails (a version that does not exist gives HTTP 404);
#   - the release's checksum file has no line, or several, for the asset;
#   - the release's checksum file and the recorded SHA-256 differ;
#   - the downloaded asset's SHA-256 differs from the recorded one;
#   - the installed program does not run or does not report the pinned version.
#
# SECURITY_TOOLS_BASE_URL replaces https://github.com for the tests (scripts/security/__tests__/install-tool.test.ts);
# it may only name a server on 127.0.0.1.

set -euo pipefail

usage() {
  echo "usage: install-tool.sh <gitleaks|osv-scanner|trivy> <bin-dir>" >&2
  exit 64
}

fail() {
  echo "::error::install-tool.sh ${tool:-}: $*" >&2
  exit 1
}

[ "$#" -eq 2 ] || usage
tool="$1"
bin_dir="$2"

case "$tool" in
  gitleaks)
    prefix=GITLEAKS
    repo=gitleaks/gitleaks
    ;;
  osv-scanner)
    prefix=OSV_SCANNER
    repo=google/osv-scanner
    ;;
  trivy)
    prefix=TRIVY
    repo=aquasecurity/trivy
    ;;
  *)
    usage
    ;;
esac

version_var="${prefix}_VERSION"
sha_var="${prefix}_SHA256"
version="${!version_var:-}"
expected="${!sha_var:-}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "$version_var must be a version such as 1.2.3 (got '${version}')"
[[ "$expected" =~ ^[0-9a-f]{64}$ ]] || fail "$sha_var must be the 64-character SHA-256 of the release asset"

case "$tool" in
  gitleaks)
    asset="gitleaks_${version}_linux_x64.tar.gz"
    sums="gitleaks_${version}_checksums.txt"
    program=gitleaks
    version_args=(version)
    ;;
  osv-scanner)
    asset="osv-scanner_linux_amd64"
    sums="osv-scanner_SHA256SUMS"
    program=osv-scanner
    version_args=(--version)
    ;;
  trivy)
    asset="trivy_${version}_Linux-64bit.tar.gz"
    sums="trivy_${version}_checksums.txt"
    program=trivy
    version_args=(--version)
    ;;
esac

base="${SECURITY_TOOLS_BASE_URL:-https://github.com}"
curl_args=(--fail --silent --show-error --location --retry 3 --retry-delay 2 --max-time 300)
if [ -n "${SECURITY_TOOLS_BASE_URL:-}" ]; then
  [[ "$base" =~ ^http://127\.0\.0\.1:[0-9]+$ ]] || fail "SECURITY_TOOLS_BASE_URL may only name http://127.0.0.1:<port> (tests)"
else
  curl_args+=(--proto '=https' --tlsv1.2)
fi
url="${base}/${repo}/releases/download/v${version}"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{ print $1 }'
  else
    shasum -a 256 "$1" | awk '{ print $1 }'
  fi
}

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

curl "${curl_args[@]}" -o "$work/$asset" "$url/$asset" || fail "cannot download $url/$asset (does version $version exist?)"
curl "${curl_args[@]}" -o "$work/$sums" "$url/$sums" || fail "cannot download the checksum file $url/$sums"

# Checksum files list "<sha256>  <name>" (or "<sha256> *<name>").
listed="$(awk -v name="$asset" '$2 == name || $2 == "*" name { print $1 }' "$work/$sums")"
count="$(printf '%s' "$listed" | grep -c . || true)"
[ "$count" -eq 1 ] || fail "$sums has $count lines for $asset (expected 1)"
[ "$listed" = "$expected" ] || fail "$sums lists $listed for $asset, but security.yml records $expected"

actual="$(sha256_of "$work/$asset")"
[ "$actual" = "$expected" ] || fail "checksum mismatch for $asset: downloaded $actual, expected $expected"

mkdir -p "$bin_dir"
case "$asset" in
  *.tar.gz)
    mkdir "$work/extract"
    tar -xzf "$work/$asset" -C "$work/extract" "$program" || fail "$asset has no $program"
    install -m 0755 "$work/extract/$program" "$bin_dir/$program"
    ;;
  *)
    install -m 0755 "$work/$asset" "$bin_dir/$program"
    ;;
esac

reported="$("$bin_dir/$program" "${version_args[@]}" 2>&1)" || fail "$program ${version_args[*]} failed: $reported"
case "$reported" in
  *"$version"*) ;;
  *) fail "$program reports '$reported', not version $version" ;;
esac

echo "Installed $tool $version ($asset, sha256 $actual) in $bin_dir"
