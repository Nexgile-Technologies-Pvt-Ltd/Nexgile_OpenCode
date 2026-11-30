#!/usr/bin/env bash
# RUN-08's wake bench (infra/runner/wake-bench.ts): wakes and crash recoveries of RUN-02's image through PLT-07's
# local Docker provider. Development and test only.
#
#   bash infra/runner/wake-bench.sh --runs 50                       # wake p50, p95 and slowest
#   bash infra/runner/wake-bench.sh --runs 0 --crash-runs 10        # kill mid-turn, then the replacement and the thread
#   bash infra/runner/wake-bench.sh --runs 0 --schedule-runs 2      # stop, wake at nextWakeAt, the task's run
#   RUNNER_IMAGE=nexgile/cloud-runner:dev bash infra/runner/wake-bench.sh --out /tmp/wake-bench.json
#
# Needs Docker and the image (bun run runner:image). Writes wake-bench.json (or --out) in the current folder.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Only local fakes and Docker are called: without the proxy variables (see wake-bench.ts)
exec env -u HTTPS_PROXY -u https_proxy -u HTTP_PROXY -u http_proxy bun "$root/infra/runner/wake-bench.ts" "$@"
