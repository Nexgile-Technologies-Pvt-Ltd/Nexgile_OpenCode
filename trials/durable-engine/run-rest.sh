#!/bin/bash
# Tests 2 and 2b and the corner cases, one after the other, because they measure time and stop shared parts.
cd "$(dirname "$0")"
psql -q postgres://postgres@127.0.0.1:5433/postgres -c 'drop database if exists trial_dbos with (force)'
for e in dbos temporal temporal-node; do timeout 280 bun test2-wait.ts $e > results/test2-$e.json 2>&1; done
for e in dbos temporal; do timeout 200 bun test2b-deadline.ts $e > results/test2b-$e.json 2>&1; done
for e in dbos temporal; do for c in two-workers-one-dead-run worker-hangs-and-wakes-up clock-five-minutes-ahead what-a-step-returns a-run-that-waits-through-many-restarts a-thousand-steps database-away-60s; do timeout 200 bun corner-cases.ts $e $c > results/corner-$e-$c.json 2>&1; done; done
echo finished > results/rest-finished
