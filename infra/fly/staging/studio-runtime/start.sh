#!/bin/bash
# Runs as root when the Machine starts, and stays as the parent of the three programs of the sandbox:
#
#   1. PostgreSQL, the Runtime's own database, on the volume. It listens on 127.0.0.1 alone.
#   2. The made-up business systems (infra/dev/fake-business.ts), on 127.0.0.1:4151, as a user of their own and with
#      an empty environment: they refuse to start with NEXGILE_ENV set to staging or production, and get no secret.
#   3. The Runtime, as uid 10001, on 127.0.0.1:4150.
#
# When one of the three ends, the other two are stopped and this script ends with 1: Fly.io starts the Machine again.
set -euo pipefail

say() { echo "[sandbox-start] $*"; }

. /usr/local/lib/nexgile-sandbox/env.sh
SECRETS="AGENTS_OWNER_PASSWORD AGENTS_PROGRAM_PASSWORD AGENTS_ENCRYPTION_KEY AGENTS_DATABASE_URL AGENTS_DATABASE_OWNER_URL DEEPSEEK_API_KEY"
PLAIN_PATH="$PATH"

install -d -m 700 -o postgres -g postgres /data/pgdata
install -d -m 700 -o 10001 -g 10001 /data/objects

# --- 1. PostgreSQL ---------------------------------------------------------------------------------------------
if [ ! -s /data/pgdata/PG_VERSION ]; then
  say "a new volume: making the database cluster"
  env -i PATH="$PLAIN_PATH" LANG=C.UTF-8 gosu postgres initdb -D /data/pgdata --encoding=UTF8 --locale=C.UTF-8 --auth-local=peer --auth-host=scram-sha-256 > /dev/null
fi
# log_min_error_statement=panic: a statement that fails is not written to the log (one of them sets a password)
env -i PATH="$PLAIN_PATH" LANG=C.UTF-8 gosu postgres postgres -D /data/pgdata \
  -c listen_addresses=127.0.0.1 -c port=5432 -c hba_file=/etc/nexgile-sandbox/pg_hba.conf \
  -c password_encryption=scram-sha-256 -c max_connections=60 -c shared_buffers=128MB \
  -c logging_collector=off -c log_min_error_statement=panic -c log_checkpoints=off &
PG_PID=$!
for _ in $(seq 1 120); do
  if gosu postgres pg_isready -q -h /var/run/postgresql -p 5432; then break; fi
  if ! kill -0 "$PG_PID" 2> /dev/null; then say "PostgreSQL ended while it started"; exit 1; fi
  sleep 0.5
done
gosu postgres pg_isready -q -h /var/run/postgresql -p 5432 || { say "PostgreSQL did not answer within a minute"; exit 1; }

# The two logins and the database of docs/agents/install.md, step 2. Every start gives the logins the passwords of
# the app's secrets, so a changed secret holds after a restart. psql reads them from its environment.
gosu postgres psql -v ON_ERROR_STOP=1 -q --no-psqlrc -h /var/run/postgresql -d postgres <<'SQL'
\getenv owner AGENTS_OWNER_PASSWORD
\getenv program AGENTS_PROGRAM_PASSWORD
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_agents') then create role nexgile_agents nologin; end if;
  if not exists (select from pg_roles where rolname = 'agents_owner') then create role agents_owner login; end if;
  if not exists (select from pg_roles where rolname = 'agents_program') then create role agents_program login; end if;
end $$;
alter role agents_owner password :'owner';
alter role agents_program password :'program';
grant nexgile_agents to agents_program;
grant nexgile_agents to agents_owner with admin option;
select 'create database nexgile_agents owner agents_owner' where not exists (select from pg_database where datname = 'nexgile_agents') \gexec
SQL
say "PostgreSQL answers, with the Runtime's two logins and its database"

# --- 2. The made-up business systems -----------------------------------------------------------------------------
env -i PATH="$PLAIN_PATH" HOME=/tmp BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 gosu 10002:10002 bun --no-env-file /opt/made-up/fake-business.js --port 4151 &
FAKE_PID=$!
for _ in $(seq 1 60); do
  if (exec 3<> /dev/tcp/127.0.0.1/4151) 2> /dev/null; then break; fi
  if ! kill -0 "$FAKE_PID" 2> /dev/null; then say "the made-up business systems ended while they started"; exit 1; fi
  sleep 0.5
done

# --- 3. The Runtime ----------------------------------------------------------------------------------------------
# A model key that is not there does not stop the Runtime (docs/agents/models.md): the first agent step says so.
if [ -z "${DEEPSEEK_API_KEY:-}" ]; then say "the secret DEEPSEEK_API_KEY is not set: agent steps will fail until it is"; fi
(
  unset AGENTS_OWNER_PASSWORD AGENTS_PROGRAM_PASSWORD
  cd /var/lib/nexgile-agents
  exec gosu 10001:10001 nexgile-agent-runtime run
) &
RUNTIME_PID=$!
for name in $SECRETS; do unset "$name"; done

stopping=0
stop_all() {
  stopping=1
  # the Runtime gives what runs 30 seconds (docs/agents/runtime.md); kill_timeout of fly.toml is longer
  kill -TERM "$RUNTIME_PID" 2> /dev/null || true
  wait "$RUNTIME_PID" 2> /dev/null || true
  kill -TERM "$FAKE_PID" 2> /dev/null || true
  gosu postgres pg_ctl -D /data/pgdata stop -m fast > /dev/null 2>&1 || true
}
trap 'say "asked to stop"; stop_all; exit 0' TERM INT

set +e
wait -n "$PG_PID" "$FAKE_PID" "$RUNTIME_PID"
ended=$?
set -e
if [ "$stopping" = 0 ]; then
  for pair in "PostgreSQL:$PG_PID" "the made-up business systems:$FAKE_PID" "the Runtime:$RUNTIME_PID"; do
    if ! kill -0 "${pair##*:}" 2> /dev/null; then say "${pair%%:*} ended (${ended}); stopping the rest"; fi
  done
  stop_all
  exit 1
fi
