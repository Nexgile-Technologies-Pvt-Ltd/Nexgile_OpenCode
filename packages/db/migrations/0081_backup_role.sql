-- 0081_backup_role: the read-only role OPS-06's daily dump runs as (infra/dr/dump-job.ts, docs/cloud/backups.md).
-- nexgile_backup may read every row of every table and sequence, and nothing else: SELECT is its only grant, and on
-- every table with row-level security a `backup_read` policy lets it see every row FOR SELECT only (it has no
-- BYPASSRLS, which managed PostgreSQL services restrict: D7 in ADR 0007). pg_dump runs with --enable-row-security, so
-- a table it cannot see in full would be dumped short; `migrate.ts verify` reports a table with row-level security and
-- without the policy, and the dump job refuses to run while one exists.
-- A later migration that enables row-level security on a table adds the same policy in the same file:
--   create policy backup_read on <table> as permissive for select to nexgile_backup using (true);

-- Roles belong to the whole server (0001_base.sql). In staging and production infra/db/bootstrap-roles.sql makes
-- nexgile_backup before this migration runs, with LOGIN and its password; the migrator may not create roles, so a
-- missing role there stops the migration with that instruction. In development and test it is made here, without
-- login.
do $$ begin
  if not exists (select from pg_roles where rolname = 'nexgile_backup') then
    if (select rolsuper or rolcreaterole from pg_roles where rolname = current_user) then
      create role nexgile_backup nologin;
    else
      raise exception 'role nexgile_backup does not exist: run infra/db/bootstrap-roles.sql first (OPS-06)';
    end if;
  end if;
end $$;

grant usage on schema public to nexgile_backup;
grant select on all tables in schema public to nexgile_backup;
grant select on all sequences in schema public to nexgile_backup;
-- Every table and sequence this migrating user creates from here on gets the same grant (as 0001_base.sql does for
-- the application roles).
alter default privileges in schema public grant select on tables to nexgile_backup;
alter default privileges in schema public grant select on sequences to nexgile_backup;

do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
    order by c.relname
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t.relname and policyname = 'backup_read') then
      execute format('create policy backup_read on public.%I as permissive for select to nexgile_backup using (true)', t.relname);
    end if;
  end loop;
end $$;
