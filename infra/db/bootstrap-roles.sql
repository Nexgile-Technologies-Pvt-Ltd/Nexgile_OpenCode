-- OPS-02 step 7: create PLT-02's three database roles in a new environment,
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
--   \password nexgile_migrator
--   \password nexgile_system
--
-- The roles (PLT-02 step 4): nexgile_app is the application role and is
-- always subject to row-level security; nexgile_migrator (creates and owns
-- the tables, used only by OPS-03's migration task) and nexgile_system (Db.system()) need
-- BYPASSRLS. None is a superuser. Safe to run again: missing roles are
-- created, attributes are reset to these values, and passwords are never
-- changed. If the managed PostgreSQL does not let its admin user grant
-- BYPASSRLS, the script stops with an error: tell PLT-02's owner before any
-- migration runs (OPS-02 step 7).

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
    CREATE ROLE nexgile_migrator LOGIN BYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nexgile_system') THEN
    CREATE ROLE nexgile_system LOGIN BYPASSRLS;
  END IF;
END
$bootstrap$;

ALTER ROLE nexgile_app LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE nexgile_migrator LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
ALTER ROLE nexgile_system LOGIN BYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

-- Stop loudly if any role ended up with the wrong attributes.
DO $check$
DECLARE
  wrong text;
BEGIN
  SELECT string_agg(rolname, ', ' ORDER BY rolname) INTO wrong
  FROM pg_roles
  WHERE (rolname = 'nexgile_app' AND (rolbypassrls OR rolsuper OR NOT rolcanlogin))
     OR (rolname IN ('nexgile_migrator', 'nexgile_system') AND (NOT rolbypassrls OR rolsuper OR NOT rolcanlogin));
  IF wrong IS NOT NULL THEN
    RAISE EXCEPTION 'bootstrap-roles: wrong attributes on %', wrong;
  END IF;
  IF (SELECT count(*) FROM pg_roles WHERE rolname IN ('nexgile_app', 'nexgile_migrator', 'nexgile_system')) <> 3 THEN
    RAISE EXCEPTION 'bootstrap-roles: expected the three nexgile_ roles';
  END IF;
END
$check$;

-- The application database, and the right to create its tables. The
-- migrator then owns every table it creates; the application roles get their
-- table grants from the migrations (0001_base.sql's default privileges).
SELECT format('CREATE DATABASE %I', :'dbname')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'dbname') \gexec

\connect :"dbname"

GRANT USAGE, CREATE ON SCHEMA public TO nexgile_migrator;
GRANT USAGE ON SCHEMA public TO nexgile_app, nexgile_system;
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
SELECT rolname, rolsuper, rolbypassrls, rolcanlogin
FROM pg_roles
WHERE rolname LIKE 'nexgile_%'
ORDER BY rolname;
