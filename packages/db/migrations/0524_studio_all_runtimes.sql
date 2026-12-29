-- OBS-5 (#2051): one page over all Runtimes of an organisation (0359, 0441, docs/agents/all-runtimes.md).
--
-- studio_runtime_numbers.judged, score_sum: what judges said of the runs of a day: how many they scored, and the sum of the scores from 1 to 5.
-- Null: the Runtime is older than that and does not say it, or keeps it back.
-- studio_runtime_numbers.kept_back: which numbers of this line the settings of the Runtime keep from Studio. They stand as 0 or null here.
-- Only a cost can stand here all the same, for the budget of a unit that counts it; nothing else shows it.
-- studio_runtimes.keeps_back: which numbers the Runtime keeps back now. Null: it never said, because it is older than that.
--
-- studio_runtime_areas: what waits for people in an area and since when, and what is left of its budget, as the Runtime told it last. An older
-- Runtime has no row. waiting null: it is kept back. budget_*: null when the area has no budget, or when it is kept back.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access
-- policies. Expand only: one new table, and columns that are null or have a constant default.
alter table studio_runtime_numbers
  add column judged integer check (judged >= 0),
  add column score_sum numeric(24, 6) check (score_sum >= 0),
  add column kept_back text[] not null default '{}';
alter table studio_runtimes add column keeps_back text[];

create table studio_runtime_areas (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  waiting integer check (waiting >= 0),
  waiting_since timestamptz,
  budget_per text check (budget_per in ('day', 'week', 'month')),
  budget_from date,
  budget_to date,
  budget_used_usd numeric(18, 6) check (budget_used_usd >= 0),
  budget_most_usd numeric(18, 6) check (budget_most_usd >= 0),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, area),
  check (waiting_since is null or waiting is not null),
  check (num_nulls(budget_per, budget_from, budget_to, budget_used_usd, budget_most_usd) in (0, 5)),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
alter table studio_runtime_areas enable row level security;
alter table studio_runtime_areas force row level security;
create policy org_isolation on studio_runtime_areas
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_areas as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_areas as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_areas as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on studio_runtime_areas as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or exists (select 1 from public.studio_runtimes parent where parent.org_id = studio_runtime_areas.org_id and parent.id = studio_runtime_areas.runtime_id));
