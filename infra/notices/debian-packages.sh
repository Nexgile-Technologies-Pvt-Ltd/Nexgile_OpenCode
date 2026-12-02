#!/bin/sh
# OPS-14 (#475): appends the image's Debian packages to its THIRD_PARTY_LICENSES.txt, each with the file that holds its
# copyright notice and licence texts (/usr/share/doc/<package>/copyright, which Debian's slim images keep). The npm
# packages above it come from scripts/licenses/collect.ts; OPS-03's CycloneDX SBOM records the same Debian packages
# for the release, but only after the build, so the image lists them itself.
#
# Both Dockerfiles run it last among the steps that install packages, from a bind mount (no copy stays in a layer):
#   RUN --mount=type=bind,source=infra/notices/debian-packages.sh,target=/tmp/debian-packages.sh \
#       sh /tmp/debian-packages.sh /usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt
# infra/tests/image-notices.test.ts runs it on the test machine's own packages.
set -eu

list="${1:?usage: debian-packages.sh <THIRD_PARTY_LICENSES.txt>}"
doc_root="${NEXGILE_DEBIAN_DOC_ROOT:-/usr/share/doc}"
test -s "$list" || { echo "debian-packages.sh: $list is missing or empty (scripts/licenses/collect.ts writes it first)" >&2; exit 1; }

# Installed packages only ("ii"): a package removed with its configuration files kept is still in dpkg's database
packages="$(dpkg-query -W -f '${db:Status-Abbrev} ${Package} ${Version}\n' | awk '$1 == "ii" { print $2, $3 }' | LC_ALL=C sort -u)"
test -n "$packages" || { echo "debian-packages.sh: dpkg-query listed no package" >&2; exit 1; }
count="$(printf '%s\n' "$packages" | wc -l | tr -d ' ')"
rule="$(printf '%80s' '' | tr ' ' '=')"

{
  printf '\n%s\n' "$rule"
  printf 'Debian packages: %s\n' "$count"
  printf '%s\n\n' "$rule"
  printf '%s\n' "The image's operating system packages: those of its Debian base image and those its Dockerfile installs."
  printf '%s\n\n' "Each package's copyright notice and licence texts are in the file named after it, in this image."
  printf '%s\n' "$packages" | while read -r name version; do
    if [ -e "$doc_root/$name/copyright" ]; then
      printf '%s %s: %s\n' "$name" "$version" "/usr/share/doc/$name/copyright"
    else
      printf '%s %s: no copyright file in this image\n' "$name" "$version"
    fi
  done
} >> "$list"
