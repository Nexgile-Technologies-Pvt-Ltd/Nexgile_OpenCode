#!/bin/bash
# Every test of the trial with one command. Needs Bun, Node.js 22, Docker, and PostgreSQL 16 on port 5433 as in the plan ("Your machine").
# The raw output is in results/. Takes about 15 minutes.
cd "$(dirname "$0")"; bun install; mkdir -p results
docker inspect temporal >/dev/null 2>&1 || docker run -d --name temporal --network host -e DB=postgres12 -e DB_PORT=5433 -e POSTGRES_USER=postgres -e POSTGRES_PWD=x -e POSTGRES_SEEDS=127.0.0.1 -e BIND_ON_IP=127.0.0.1 -e TEMPORAL_BROADCAST_ADDRESS=127.0.0.1 -e SKIP_ADD_CUSTOM_SEARCH_ATTRIBUTES=true temporalio/auto-setup:latest; sleep 25
for e in dbos temporal temporal-node; do bun test1-stop.ts $e 200 > results/test1-$e.json & done; wait
psql -q postgres://postgres@127.0.0.1:5433/postgres -c 'drop database if exists trial_dbos with (force)'
for e in dbos temporal; do bun test3-upgrade.ts $e 100 > results/test3-$e.json; done
./test4-offline.sh dbos > results/test4-dbos.txt 2>&1; ./test4-offline.sh temporal > results/test4-temporal.txt 2>&1
./test4-offline.sh temporal -e TEMPORAL_VERSION_CHECK_DISABLED=1 > results/test4-temporal-check-off.txt 2>&1
./run-rest.sh
bun rewind.ts > results/corner-dbos-rewind.json; bun spec-in-sandbox.ts 2>&1 | tail -1 > results/corner-temporal-agent-spec.json
TRIAL_PLAIN_ALL=1 bun test1-stop.ts dbos 15 > results/plain-all.txt 2>&1
