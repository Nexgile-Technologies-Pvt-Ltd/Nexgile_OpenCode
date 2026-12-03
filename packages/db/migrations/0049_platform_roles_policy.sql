-- 0049_platform_roles_policy: row-level security no longer depends on BYPASSRLS (D7 in ADR 0007, decided on
-- 2026-12-03 with D2: AWS, GCP, Azure and Oracle Cloud). Managed PostgreSQL services restrict BYPASSRLS, each in its
-- own way, so nexgile_migrator and nexgile_system are created NOBYPASSRLS everywhere (infra/db/bootstrap-roles.sql),
-- and every table with row-level security gets a permissive policy that lets exactly these two roles see and write
-- every row. nexgile_app is still held by org_isolation and user_isolation: the new policy names other roles only.
-- A later migration that enables row-level security on a table adds the same policy in the same file;
-- `migrate.ts verify` reports a table without it.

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
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t.relname and policyname = 'platform_roles') then
      execute format('create policy platform_roles on public.%I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t.relname);
    end if;
  end loop;
end $$;

-- Development and test: 0001_base.sql created both roles with BYPASSRLS when they were missing. Take it away where
-- the migrating user may (a superuser: the local container and the test harness), so these environments run under
-- the same rules as staging and production. Elsewhere the roles were created NOBYPASSRLS and nothing changes.
do $$
begin
  if (select rolsuper from pg_roles where rolname = current_user) then
    alter role nexgile_migrator nobypassrls;
    alter role nexgile_system nobypassrls;
  end if;
end $$;
