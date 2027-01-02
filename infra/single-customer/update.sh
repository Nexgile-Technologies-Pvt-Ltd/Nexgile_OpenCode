#!/bin/sh
# Takes this installation to another version in versions/, forwards or back (docs/cloud/single-customer.md#versions):
#
#   sh update.sh 2027.1.1
#
# `docker compose up` alone would stop everything before it begins. This takes one part after the other: first the tables, which the version that runs goes on working with, then one copy of the
# platform while the other one answers, then that one, then the rest. Until the first copy answers, a step that fails changes nothing: the version that runs goes on.
set -eu
cd "$(dirname "$0")"

to=${1:-}
if [ -z "$to" ] || [ ! -f "versions/$to/compose.yaml" ]; then
  echo "sh update.sh <version>: versions/ holds $(ls versions | tr '\n' ' ')" >&2
  exit 2
fi
from=$(sed -n 's/^x-version: "\(.*\)"$/\1/p' compose.yaml)
next() { docker compose --progress quiet --project-directory . -f "versions/$to/compose.yaml" "$@"; }
stays() {
  echo "$1 Nothing changed: version $from goes on." >&2
  exit 1
}

echo "From version $from to $to."
# a machine without a registry has them already
next --profile machine --profile by-hand pull --quiet --policy missing || stays 'An image did not come.'
next run --rm --no-deps prepare || stays 'The installation is not ready.'
for step in logins migrate buckets; do
  next run --rm --no-deps "$step" || stays "The step \"$step\" failed."
done
if ! next up -d --no-deps --wait --wait-timeout 300 platform-1; then
  next logs --tail 40 platform-1 >&2 || true
  docker compose --progress quiet up -d --no-deps --wait --wait-timeout 300 platform-1 || true
  stays "The platform of version $to did not start."
fi
next up -d --no-deps --wait --wait-timeout 300 platform-2
cp "versions/$to/compose.yaml" compose.yaml.part
mv compose.yaml.part compose.yaml
# the front door is shut for a second now; the workspaces run on while their machine's program is replaced
docker compose --progress quiet up -d --wait --wait-timeout 300 --remove-orphans
echo "Version $to runs. Back: sh update.sh $from"
