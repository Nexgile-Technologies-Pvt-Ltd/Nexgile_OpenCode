-- RPL-7 (#1043): where each feature of a project is live (apps/platform-api/src/specs/places, docs/specs/places.md).
--
-- project_places: the countries, customers or sites of a project, each in one group or none. spec_projects.places_word: what
-- the team calls them. The names can be those of customers: the service shows them only to people with a role of their own on
-- the project.
--
-- feature_place_states: the state of a feature in a place, with the day it began. No row: not yet. A row goes with the
-- feature or the place.
--
-- feature_place_changes: one row for each action that set states, so that it can be taken back as one. cells holds the ids of
-- the features (docs) and places it changed, and by state the pairs of their indexes before and after, no name. The service keeps
-- the latest 100 of a project. step_name: the transition step (RPL-3) it came from.
--
-- parity_steps.places: the places a transition step is about; a deleted place is taken out by the service. places_answer: what
-- a person said once the step was over: its states were set, or left as they were.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only.
create table project_places (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  group_name text check (char_length(group_name) between 1 and 100),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index project_places_project_idx on project_places (org_id, project_id);
create index project_places_created_by_idx on project_places (created_by) where created_by is not null;
alter table project_places enable row level security;
alter table project_places force row level security;
create policy org_isolation on project_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_places as permissive for select to nexgile_backup using (true);

create table feature_place_states (
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  place_id uuid not null,
  state text not null check (state in ('pilot', 'live', 'off', 'not_planned')),
  since date,
  updated_at timestamptz not null default now(),
  primary key (org_id, document_id, place_id),
  check (state not in ('live', 'off') or since is not null),
  check (state <> 'not_planned' or since is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, place_id) references project_places (org_id, id) on delete cascade
);
create index feature_place_states_project_idx on feature_place_states (org_id, project_id);
create index feature_place_states_place_idx on feature_place_states (org_id, place_id);
alter table feature_place_states enable row level security;
alter table feature_place_states force row level security;
create policy org_isolation on feature_place_states
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_place_states as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_place_states as permissive for select to nexgile_backup using (true);

create table feature_place_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  at timestamptz not null,
  by_user uuid references users(id) on delete set null,
  state text check (state in ('not_yet', 'pilot', 'live', 'off', 'not_planned')),
  since date,
  step_id uuid,
  step_name text check (char_length(step_name) between 1 and 200),
  cells jsonb not null check (jsonb_typeof(cells) = 'object' and octet_length(cells::text) <= 8388608),
  cell_count integer not null check (cell_count >= 1),
  undone_at timestamptz,
  undone_by uuid references users(id) on delete set null,
  check ((step_name is null) = (state is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, step_id) references parity_steps (org_id, id) on delete set null (step_id)
);
create index feature_place_changes_project_idx on feature_place_changes (org_id, project_id, at desc, id desc);
create index feature_place_changes_step_idx on feature_place_changes (org_id, step_id) where step_id is not null;
create index feature_place_changes_by_user_idx on feature_place_changes (by_user) where by_user is not null;
create index feature_place_changes_undone_by_idx on feature_place_changes (undone_by) where undone_by is not null;
alter table feature_place_changes enable row level security;
alter table feature_place_changes force row level security;
create policy org_isolation on feature_place_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_place_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_place_changes as permissive for select to nexgile_backup using (true);

alter table spec_projects add column places_word text;
alter table spec_projects add constraint spec_projects_places_word_check check (char_length(places_word) between 1 and 40) not valid;
alter table parity_steps add column places uuid[] not null default '{}';
alter table parity_steps add constraint parity_steps_places_check check (cardinality(places) <= 300) not valid;
alter table parity_steps add column places_answer text;
alter table parity_steps add constraint parity_steps_places_answer_check check (places_answer in ('set', 'left')) not valid;
