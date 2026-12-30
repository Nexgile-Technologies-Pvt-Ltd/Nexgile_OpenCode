-- SEE-4 (#2197): reports of the use of agents for any days over all connected Runtimes of an organisation (docs/agents/all-runtimes.md).
--
-- studio_runtime_areas.tells_use: what the administrators of the area let Studio know of it: 'no', 'numbers', or 'people' too. Null: the Runtime is older
-- than that.
--
-- studio_runtime_use: what was used on a day in an area, as the area's own reports have it, in lines that add up. of: what the lines of a day are by, because a
-- run with two agents stands in the lines of both and once in those of 'all'. name: the agent, the workflow, the version or the model. The times of the runs stand
-- there as how often each was there (*_steps, *_times), so that the middle of many days can be said. A number that is null is kept back by the
-- Runtime, or the area has said nothing of it. who_*: null unless the area names people; who_key is the same for one person in every Runtime when their
-- email is known. Each day is told as a whole and takes the place of what was there. Kept for 400 days, as studio_runtime_numbers.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access
-- policies. Expand only: one new table, and a column that is null.
alter table studio_runtime_areas add column tells_use text check (tells_use in ('no', 'numbers', 'people'));

create table studio_runtime_use (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  day date not null,                               -- in the time zone of the area
  line integer not null check (line >= 0),
  of text not null check (of in ('all', 'agent', 'workflow', 'release', 'model')),
  name text not null check (length(name) <= 300),
  package text not null check (package ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  cost_centre text not null check (length(cost_centre) <= 300),
  who_kind text check (who_kind in ('person', 'key', 'gone', 'people', 'nobody')),
  who_key text check (length(who_key) <= 500),
  who_name text check (length(who_name) <= 300),
  who_email text check (length(who_email) <= 300),
  runs bigint check (runs >= 0),
  all_runs bigint check (all_runs >= 0),
  talks bigint check (talks >= 0),
  failed bigint check (failed >= 0),
  waited bigint check (waited >= 0),
  worked_ms bigint check (worked_ms >= 0),
  worked_steps bigint[],
  worked_times integer[],
  first_ms bigint check (first_ms >= 0),
  first_steps bigint[],
  first_times integer[],
  saved_minutes numeric check (saved_minutes >= 0),
  cost_usd numeric check (cost_usd >= 0),
  calls bigint check (calls >= 0),
  calls_without_price bigint check (calls_without_price >= 0),
  tokens_in bigint check (tokens_in >= 0),
  tokens_cached bigint check (tokens_cached >= 0),
  tokens_out bigint check (tokens_out >= 0),
  tokens_thinking bigint check (tokens_thinking >= 0),
  judged bigint check (judged >= 0),
  score_sum numeric check (score_sum >= 0),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, area, day, line),
  check ((who_kind is null) = (who_key is null)),
  check (cardinality(worked_steps) = cardinality(worked_times) and cardinality(first_steps) = cardinality(first_times)),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_runtime_use_day on studio_runtime_use (day);
create index studio_runtime_use_of on studio_runtime_use (org_id, of, day);
alter table studio_runtime_use enable row level security;
alter table studio_runtime_use force row level security;
create policy org_isolation on studio_runtime_use
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_runtime_use as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_runtime_use as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_runtime_use as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on studio_runtime_use as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or exists (select 1 from public.studio_runtimes parent where parent.org_id = studio_runtime_use.org_id and parent.id = studio_runtime_use.runtime_id));
