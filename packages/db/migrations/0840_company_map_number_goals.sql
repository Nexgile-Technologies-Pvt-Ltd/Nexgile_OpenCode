-- USE-6 (#2470): goals of workstreams that are measured by numbers of the company map (apps/platform-api/src/company-map/watched-numbers/goals.ts, docs/cloud/workstream-goals.md).
--
-- The goal itself, with every value, is in its workspace. Here is how one stands that is not over, for the page of its number and for the list of everything that uses an entry of the map.
--   goal_id, project_id, version: of the workspace. What it tells with a lower version than the one here is old. workstream, slug: what people call the workstream, and its name in an address.
--   person_id: whoever set it, in whose name it is asked; null once they have left.
--   number_id: the number that is the goal. Null: numbers only measure what must not get worse, and stand in company_map_uses. days: over how many days it is asked (null: over everything).
--   meaning: a digest of what the number meant when its values began to count.
--   first_value, value: of the first measurement and of the last one that had an answer, over from_day to to_day, at measured_at. message: why the last one had none.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- It goes with its workspace. Expand only: a new table that the release before this one does not know.
create table company_map_number_goals (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  project_id text not null check (char_length(project_id) between 1 and 200),
  goal_id text not null check (char_length(goal_id) between 1 and 200),
  version integer not null check (version > 0),
  workstream text not null check (char_length(workstream) between 1 and 500),
  slug text not null check (char_length(slug) between 1 and 200),
  person_id uuid,
  way text not null check (way in ('under', 'over')),
  target double precision not null,
  until date,
  unit text not null check (char_length(unit) <= 100),
  is_paused boolean not null,
  number_id text check (char_length(number_id) between 1 and 200),
  days smallint check (days between 1 and 366),
  meaning text check (char_length(meaning) between 1 and 200),
  first_value text check (char_length(first_value) <= 400),
  value text check (char_length(value) <= 400),
  from_day date,
  to_day date,
  measured_at timestamptz,
  message text check (char_length(message) <= 2000),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, person_id) references memberships (org_id, user_id) on delete set null (person_id),
  check ((from_day is null) = (to_day is null)),
  check ((value is null) = (measured_at is null)),
  check ((value is null) = (first_value is null))
);
create unique index company_map_number_goals_goal_idx on company_map_number_goals (workspace_id, goal_id);
create index company_map_number_goals_number_idx on company_map_number_goals (org_id, number_id) where number_id is not null;
create index company_map_number_goals_person_idx on company_map_number_goals (org_id, person_id) where person_id is not null;

alter table company_map_number_goals enable row level security;
alter table company_map_number_goals force row level security;
create policy org_isolation on company_map_number_goals using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_number_goals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_number_goals as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_number_goals as restrictive for select to nexgile_app using ((select public.guest_open()));
