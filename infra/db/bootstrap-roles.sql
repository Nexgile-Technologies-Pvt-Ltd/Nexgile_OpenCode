-- OPS-02 step 7: create PLT-02's three database roles, and OPS-06's dump role, in a new environment,
-- once, before the first migration. Run by the engineer applying the
-- environment, with the postgres module's admin credentials (admin_secret_ref),
-- never by a service:
--
--   psql "host=<endpoint> port=5432 dbname=postgres user=<admin> sslmode=verify-full sslrootcert=<ca_bundle>" \
--     -v ON_ERROR_STOP=1 -f infra/db/bootstrap-roles.sql
--
-- It also creates the application database (nexgile, the database name of
-- DATABASE_URL; pass -v dbname=<name> for another) when it is missing, and
-- lets nexgile_migrator create objects in its public schema: since PostgreSQL
-- 15 only the database owner may, so without this grant the first migration
-- fails with "permission denied for schema public".
--
-- Then, in the same session or a new one, set each password from the secret
-- manager with psql's \password command, which hashes it on your machine, so
-- the password never reaches a file, a command line or the server's log:
--
--   \password nexgile_app
--   \password nexgile_backup
--   \password nexgile_migrator
--   \password nexgile_system
--
-- The roles (PLT-02 step 4): nexgile_app is the application role and is
-- always subject to row-level security; nexgile_migrator (creates and owns
-- the tables, used only by OPS-03's migration task) and nexgile_system
-- (Db.system()) see every row through the permissive `platform_roles`
-- policy that 0049_platform_roles_policy.sql puts on every table with
-- row-level security. No role has BYPASSRLS and none is a superuser, so the
-- script asks nothing of the admin user that a managed PostgreSQL restricts
-- (D7 in ADR 0007, decided on 2026-12-03 with D2: AWS, GCP, Azure and
-- Oracle Cloud). Safe to run again: missing roles are created, attributes
-- are reset to these values, and passwords are never changed.

\set ON_ERROR_STOP on
\if :{?dbname}
\else
  \set dbname nexgile
\endif

DO $bootstrap$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexgile_app') THEN
    CREATE ROLE nexgile_app LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexgile_migrator') THEN
    CREATE ROLE nexgile_migrator LOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexgile_system') THEN
    CREATE ROLE nexgile_system LOGIN NOBYPASSRLS;
  END IF;
  -- OPS-06's daily dump (infra/dr/dump-job.ts): SELECT and the backup_read
  -- policy only (packages/db/migrations/0081_backup_role.sql).
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexgile_backup') THEN
    CREATE ROLE nexgile_backup LOGIN NOBYPASSRLS;
  END IF;
END
$bootstrap$;

-- Only the attributes an admin with CREATEROLE and CREATEDB may name: since
-- PostgreSQL 16 a role that is not a superuser may not even repeat
-- NOSUPERUSER, NOBYPASSRLS or NOREPLICATION in ALTER ROLE ("permission
-- denied to alter role"), which is what a managed service's admin user is.
-- Those three are checked below instead.
ALTER ROLE nexgile_app LOGIN NOCREATEDB NOCREATEROLE;
ALTER ROLE nexgile_migrator LOGIN NOCREATEDB NOCREATEROLE;
ALTER ROLE nexgile_system LOGIN NOCREATEDB NOCREATEROLE;
ALTER ROLE nexgile_backup LOGIN NOCREATEDB NOCREATEROLE;
-- A second lock besides its grants: every transaction of the dump role is
-- read only unless it asks otherwise.
ALTER ROLE nexgile_backup SET default_transaction_read_only = on;

-- A superuser (a self-managed server) may also name the other three, and
-- resets them here; any other admin gets the check below.
DO $reset$
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) THEN
    ALTER ROLE nexgile_app NOSUPERUSER NOBYPASSRLS NOREPLICATION;
    ALTER ROLE nexgile_migrator NOSUPERUSER NOBYPASSRLS NOREPLICATION;
    ALTER ROLE nexgile_system NOSUPERUSER NOBYPASSRLS NOREPLICATION;
    ALTER ROLE nexgile_backup NOSUPERUSER NOBYPASSRLS NOREPLICATION;
  END IF;
END
$reset$;

-- Stop loudly if any role ended up with the wrong attributes (on a managed
-- service, a role made earlier with BYPASSRLS, SUPERUSER or REPLICATION needs
-- the provider's own way to remove it, or to be dropped and made again by
-- this script).
DO $check$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO wrong
  FROM pg_roles
  WHERE rolname IN ('nexgile_app', 'nexgile_migrator', 'nexgile_system', 'nexgile_backup')
    AND (rolbypassrls OR rolsuper OR rolreplication OR NOT rolcanlogin);
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'bootstrap-roles: wrong attributes on %', wrong;
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('nexgile_app', 'nexgile_migrator', 'nexgile_system', 'nexgile_backup')) <> 4 THEN
    RAISE EXCEPTION 'bootstrap-roles: expected the four nexgile_ roles';
  END IF;
END
$check$;

-- The application database, and the right to create its tables. The
-- migrator then owns every table it creates; the application roles get their
-- table grants from the migrations (0001_base.sql's default privileges).
SELECT format('CREATE DATABASE %I', :'dbname')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'dbname') \gexec

\connect :"dbname"

-- The extensions the migrations use (0004_identity.sql: citext). The
-- migrator is not the database owner, so it may not create one itself, and
-- the migration's own CREATE EXTENSION IF NOT EXISTS then does nothing. On
-- Azure, citext must also be allowed in the server's azure.extensions
-- parameter (the azure folder of OPS-02's postgres module sets it).
SELECT 'CREATE EXTENSION citext'
WHERE NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'citext') \gexec

-- pgvector 0.8.0 or later, for search by meaning (ADR 0021). It is not a
-- trusted extension, so only this admin can create it, and the platform works
-- without it: a server that has none, or refuses it (Azure: azure.extensions
-- must allow VECTOR; Oracle Cloud: oci.admin_enabled_extensions), does not
-- stop this script. Its last line says what came of it. Run the script again
-- after the server got the extension.
DO $vector$
BEGIN
  PERFORM set_config('bootstrap.vector_error', '', false);
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')
    AND EXISTS (
      SELECT 1 FROM pg_available_extensions
      WHERE name = 'vector' AND string_to_array(substring(default_version FROM '^[0-9.]*[0-9]'), '.')::int[] >= ARRAY[0, 8]
    )
  THEN
    CREATE EXTENSION vector;
  END IF;
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('bootstrap.vector_error', SQLERRM, false);
END
$vector$;

GRANT USAGE, CREATE ON SCHEMA public TO nexgile_migrator;
GRANT USAGE ON SCHEMA public TO nexgile_app, nexgile_system, nexgile_backup;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

DO $schema$
BEGIN
  IF NOT has_schema_privilege('nexgile_migrator', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'bootstrap-roles: nexgile_migrator cannot create objects in schema public of %', current_database();
  END IF;
  IF has_schema_privilege('nexgile_app', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'bootstrap-roles: nexgile_app must not create objects in schema public of %', current_database();
  END IF;
END
$schema$;

-- The acceptance check of OPS-02 (paste this output in the pull request).
SELECT rolname, rolsuper, rolbypassrls, rolreplication, rolcanlogin
FROM pg_roles
WHERE rolname IN ('nexgile_app', 'nexgile_migrator', 'nexgile_system', 'nexgile_backup')
ORDER BY rolname;

SELECT coalesce(
  (SELECT 'pgvector ' || extversion FROM pg_extension WHERE extname = 'vector'),
  'off, no pgvector 0.8.0 or later: '
    || coalesce(nullif(current_setting('bootstrap.vector_error'), ''), (SELECT 'the server offers only ' || default_version FROM pg_available_extensions WHERE name = 'vector'), 'the server does not have it')
    || ' (docs/cloud/database.md, "Search by meaning")'
) AS search_by_meaning;
