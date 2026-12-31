-- SEE-4 (#2197): who builds in Studio, for any days (docs/agents/who-builds.md).
--
-- studio_try_days: how many tries and runs of tests somebody asked for on a day in a project, and what the tries cost. A request to a Runtime is
-- deleted after 30 days with what was typed into it (`studio.runtimes.watch`), and in the same statement its number is added here, so that each one is either
-- there or here and is counted once. Several rows can be about the same day. No words, no values and no result are in it.
--   person_id null: the account was deleted. day: in the time zone of the organisation at that time. Kept for 400 days, as studio_runtime_numbers.
--
-- studio_keep_tries(runtime): before a Runtime is removed with its requests, the same for those. It sees also the projects that are shut to whoever removes it,
-- because their tries go too, and tells nothing of them.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access
-- policies. Expand only: a new table and a function.
create table studio_try_days (
  id uuid not null default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  person_id uuid references users(id) on delete set null,
  day date not null,
  kind text not null check (kind in ('try', 'tests')),
  number integer not null check (number >= 1),
  cost_usd numeric not null default 0 check (cost_usd >= 0),
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_try_days_project on studio_try_days (org_id, project_id);
create index studio_try_days_person on studio_try_days (person_id) where person_id is not null;
create index studio_try_days_day on studio_try_days (day);
alter table studio_try_days enable row level security;
alter table studio_try_days force row level security;
create policy org_isolation on studio_try_days
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_try_days as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_try_days as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_try_days as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_try_days as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create function studio_keep_tries(p_runtime uuid) returns void
language sql volatile security definer set search_path = pg_catalog, public as $$
  with old as (
    delete from public.studio_runtime_orders
    where org_id = nullif(current_setting('app.org_id', true), '')::uuid and runtime_id = p_runtime and kind in ('try', 'tests')
    returning org_id, id, project_id, kind, created_by, created_at, by_runtime
  )
  insert into public.studio_try_days (org_id, project_id, person_id, day, kind, number, cost_usd)
  select o.org_id, o.project_id, o.created_by, (o.created_at at time zone coalesce(g.settings->>'timeZone', 'UTC'))::date, o.kind, count(*), coalesce(sum(t.cost_usd), 0)
  from old o join public.organizations g on g.id = o.org_id left join public.studio_tries t on t.org_id = o.org_id and t.id = o.id
  where not o.by_runtime group by 1, 2, 3, 4, 5
$$;
revoke all on function studio_keep_tries(uuid) from public;
grant execute on function studio_keep_tries(uuid) to nexgile_app;
