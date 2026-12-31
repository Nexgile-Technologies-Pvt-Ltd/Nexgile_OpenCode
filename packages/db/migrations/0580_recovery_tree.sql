-- WHL-2 (#2245): the tree of a whole product, which a person looks at and approves before anything of it is written
-- (apps/platform-api/src/specs/recovery/tree-store.ts, docs/specs/recovery-runs.md, "The tree of the product").
--
-- recovery_runs.tree: what was read, what is no feature and why, and the parts that several features use. Null: the run has no
-- tree, and works through areas cut by folder. tree_version: one higher with each change of the tree; who approves names the one
-- they saw. model_word: how hard the work is, as the person who approved said it. The pause `part`: what a person approved
-- first is written, and the rest of the tree waits for them.
--
-- recovery_features: the features of the tree. parent_id and position: its place. code: the prefix of the numbers of its
-- requirements. places, sources and differences: the folders and files it is made of, the documents that speak of it, and what these say
-- otherwise than the code. files: those that belong to it and to no part of it. requirements: how many the agent expects; null: a
-- guess from the files. reason: why a person or the agent left it out; left_with: the feature that it was left out with. changed and changed_by:
-- what of it is other than the agent wrote it, and whose the last change is. approved_at: from then on it stays as it is.
--
-- recovery_tree_changes: what changed the tree. ask: what a person said to the agent, answer: its sentence about it, skipped: changes that
-- it could not make. before: the features
-- as they were, to take the change back; only the newest changes have it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit
-- policies, indexes starting with org_id. Everything goes with the run and the project. Expand only.
alter table recovery_runs add column tree jsonb check (jsonb_typeof(tree) = 'object' and octet_length(tree::text) <= 8388608);
alter table recovery_runs add column tree_version integer not null default 0 check (tree_version >= 0);
alter table recovery_runs add column model_word text check (model_word in ('recommended', 'strong', 'quick'));
alter table recovery_runs drop constraint recovery_runs_pause_check;
alter table recovery_runs add constraint recovery_runs_pause_check check (pause in ('person', 'budget', 'daily_limit', 'failures', 'agent_unavailable', 'part')) not valid;
alter table recovery_runs validate constraint recovery_runs_pause_check;

create table recovery_features (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  parent_id uuid,
  position integer not null check (position >= 1),
  code text not null check (code ~ '^[A-Z][A-Z0-9]{0,9}(-[A-Z][A-Z0-9]{0,9}){0,3}$'),
  name text not null check (char_length(name) between 1 and 200),
  sentence text not null default '' check (char_length(sentence) <= 300),
  places jsonb not null default '[]'::jsonb check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 4194304),
  sources jsonb not null default '[]'::jsonb check (jsonb_typeof(sources) = 'array' and octet_length(sources::text) <= 262144),
  differences jsonb not null default '[]'::jsonb check (jsonb_typeof(differences) = 'array' and octet_length(differences::text) <= 1048576),
  files integer not null default 0 check (files >= 0),
  requirements integer check (requirements >= 0),
  state text not null default 'in' check (state in ('in', 'left_out')),
  reason text check (char_length(reason) between 1 and 500),
  left_with uuid,
  document_id uuid,
  changed text[] not null default '{}',
  changed_by text check (changed_by in ('person', 'agent')),
  approved_at timestamptz,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (parent_id <> id),
  check (state = 'left_out' or (reason is null and left_with is null)),
  check (approved_at is null or state = 'in'),
  unique (org_id, id),
  constraint recovery_features_code_key unique (org_id, run_id, code) deferrable initially deferred,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade,
  foreign key (org_id, parent_id) references recovery_features (org_id, id) deferrable initially deferred,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index recovery_features_run_idx on recovery_features (org_id, run_id, parent_id, position);
create index recovery_features_project_idx on recovery_features (org_id, project_id);
create index recovery_features_parent_idx on recovery_features (org_id, parent_id) where parent_id is not null;
create index recovery_features_document_idx on recovery_features (org_id, document_id) where document_id is not null;
alter table recovery_features enable row level security;
alter table recovery_features force row level security;
create policy org_isolation on recovery_features
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_features as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_features as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_features as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table recovery_tree_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  run_id uuid not null,
  tree_version integer check (tree_version >= 1),
  changed_by text not null check (changed_by in ('person', 'agent')),
  user_id uuid references users (id) on delete set null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  ask text check (char_length(ask) between 1 and 2000),
  state text not null check (state in ('working', 'made', 'nothing', 'failed', 'taken_back')),
  answer text check (char_length(answer) between 1 and 600),
  error text check (char_length(error) between 1 and 60),
  skipped integer not null default 0 check (skipped >= 0),
  feature_ids uuid[] not null default '{}' check (cardinality(feature_ids) <= 1000),
  before jsonb check (jsonb_typeof(before) = 'object' and octet_length(before::text) <= 33554432),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  check ((ended_at is null) = (state = 'working')),
  check ((state = 'failed') = (error is not null)),
  check (state <> 'working' or ask is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references recovery_runs (org_id, id) on delete cascade
);
create index recovery_tree_changes_run_idx on recovery_tree_changes (org_id, run_id, created_at desc, id desc);
create unique index recovery_tree_changes_working_key on recovery_tree_changes (org_id, run_id) where state = 'working';
create unique index recovery_tree_changes_job_key on recovery_tree_changes (agent_job_id) where agent_job_id is not null;
create index recovery_tree_changes_project_idx on recovery_tree_changes (org_id, project_id);
create index recovery_tree_changes_user_idx on recovery_tree_changes (user_id) where user_id is not null;
alter table recovery_tree_changes enable row level security;
alter table recovery_tree_changes force row level security;
create policy org_isolation on recovery_tree_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on recovery_tree_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on recovery_tree_changes as permissive for select to nexgile_backup using (true);
create policy area_limit on recovery_tree_changes as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
