#!/bin/bash
# Test 4: install nothing, run in a network without a way out. ./test4-offline.sh <dbos|temporal> [extra env for the Temporal server]
set -u
cd "$(dirname "$0")"
E=$1; shift || true
NET=trial-offline-$E; SUB=10.77.$([ "$E" = dbos ] && echo 1 || echo 2)
docker rm -f $E-dns $E-pg $E-server $E-app >/dev/null 2>&1; docker network rm $NET >/dev/null 2>&1
docker network create --internal --subnet $SUB.0/24 $NET >/dev/null
docker run -d --name $E-dns --network $NET --ip $SUB.53 -v "$PWD":/trial:ro -w /trial oven/bun:1.4.5-slim bun dns-log.ts >/dev/null
python3 -I sniff.py $SUB. > /tmp/sniff-$E.json & SNIFF=$!
docker run -d --name $E-pg --network $NET --dns $SUB.53 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16 >/dev/null
until docker exec $E-pg pg_isready -h 127.0.0.1 -q 2>/dev/null; do sleep 0.5; done
echo "way out from the network: $(docker run --rm --network $NET --dns $SUB.53 oven/bun:1.4.5-slim bun -e 'await fetch("https://1.1.1.1",{signal:AbortSignal.timeout(3000)}).then(()=>console.log("OPEN"),e=>console.log("closed ("+(e.code??e.name)+")"))')"
if [ "$E" = temporal ]; then
  docker run -d --name $E-server --network $NET --dns $SUB.53 -e DB=postgres12 -e DB_PORT=5432 -e POSTGRES_USER=postgres -e POSTGRES_PWD=x -e POSTGRES_SEEDS=$E-pg -e SKIP_ADD_CUSTOM_SEARCH_ATTRIBUTES=true "$@" temporalio/auto-setup:latest >/dev/null
  for i in $(seq 60); do docker logs $E-server 2>&1 | grep -q "Default namespace default registration complete" && break; sleep 0.5; done; sleep 3; docker logs $E-server > /tmp/offline-server.log 2>&1; docker ps -a --format '{{.Names}} {{.Status}}' | grep $E-server
fi
docker run --rm --name $E-app --network $NET --dns $SUB.53 -v "$PWD":/trial -w /trial -e TRIAL_PG=postgres://postgres@$E-pg:5432 -e TEMPORAL_ADDRESS=$E-server:7233 oven/bun:1.4.5-slim bun smoke.ts $E 2>&1 | cut -c1-400
sleep ${WATCH:-10}
echo "questions for names, as the name server saw them:"; docker logs $E-dns 2>&1 | grep question | sort | uniq -c
kill $SNIFF; wait $SNIFF 2>/dev/null; echo "packets: $(cat /tmp/sniff-$E.json)"
docker rm -f $E-dns $E-pg $E-server $E-app >/dev/null 2>&1; docker network rm $NET >/dev/null
