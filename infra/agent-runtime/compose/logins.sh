#!/bin/sh
# The logins and the database of the Runtime, as docs/agents/database.md describes them. PostgreSQL runs it once, on an empty volume.
set -eu
psql -v ON_ERROR_STOP=1 --username postgres \
  --set owner_password="$(cat /keys/owner-password)" --set program_password="$(cat /keys/program-password)" <<'SQL'
create role nexgile_agents nologin;
create role agents_owner login password :'owner_password';
create role agents_program login password :'program_password';
grant nexgile_agents to agents_program;
grant nexgile_agents to agents_owner with admin option;
create database nexgile_agents owner agents_owner;
SQL
