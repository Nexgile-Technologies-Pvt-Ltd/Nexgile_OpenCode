-- RPO-15 (#989): the forks of a product, one for each customer, compared with the repository they came from
-- (apps/platform-api/src/specs/product-forks, docs/specs/product-forks.md).
--
-- project_forks: a connected repository of a project that is a fork of another one of it (base_id), with the name of who
-- it is for. A project has one base (the service keeps that). Both go with their repository's connection.
--
-- fork_comparisons: one comparison of a fork with its base: `waiting` (another one of the project is looked at), `looking` (the
-- worker compares the code), `ready` (some of it waits for a person to have it read), `reading` (the agent reads it), `stopped`,
-- `done`, `failed`. error: why it failed or stopped, a code; error_side: the repository it is about. Two comparisons of one fork
-- are never at work together (the unique index). history: whether the two have a commit in common, ancestor the last such one,
-- behind and ahead how many commits of the base the fork does not have and how many of its own it has. The files are counted
-- without those that are only formatted differently.
--
-- fork_comparison_items: what the fork does with a feature (document_id) or with a folder of code that no feature describes (area,
-- '' for the files beside the folders): the verdict, cause (which side changed it), reason (why nothing can be said), pairs (the
-- names of the files that are different), places (the lines of both sides that a person opens). digest: a sign of what the
-- agent reads; with the same one the next comparison takes over what it said. state, agent_job_id, error, findings (what the
-- agent says is different, with the lines of both sides), cost_usd (of all tries) and cost_before_usd (of the tries before the
-- last one) belong to the reading. suggestion_id: the last suggestion that says in the feature document that the fork does not
-- have it (one of a finding is in findings). No line of code is kept.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. area_limit (SGN-7): nobody with a role on a part of the project only reads them.
-- Everything goes with the project. Expand only.
create table project_forks (
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  base_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  position integer not null check (position >= 1),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, repository_id),
  check (repository_id <> base_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade,
  foreign key (org_id, base_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index project_forks_project_idx on project_forks (org_id, project_id, position);
create index project_forks_base_idx on project_forks (org_id, base_id);
create index project_forks_created_by_idx on project_forks (created_by) where created_by is not null;
alter table project_forks enable row level security;
alter table project_forks force row level security;
create policy org_isolation on project_forks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_forks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_forks as permissive for select to nexgile_backup using (true);
create policy area_limit on project_forks as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table fork_comparisons (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'looking', 'ready', 'reading', 'stopped', 'done', 'failed')),
  error text check (char_length(error) between 1 and 80),
  error_side text check (error_side in ('base', 'fork')),
  base_commit text check (base_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  fork_commit text check (fork_commit ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  history text check (history in ('common', 'none', 'unknown')),
  ancestor text check (ancestor ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  ancestor_at timestamptz,
  behind integer check (behind >= 0),
  ahead integer check (ahead >= 0),
  files_same integer not null default 0 check (files_same >= 0),
  files_changed integer not null default 0 check (files_changed >= 0),
  files_missing integer not null default 0 check (files_missing >= 0),
  files_only integer not null default 0 check (files_only >= 0),
  created_by uuid references users (id) on delete set null,
  started_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  looked_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((ancestor is not null) = (history is not null and history = 'common')),
  check (looked_at is null or (base_commit is not null and fork_commit is not null and history is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references project_forks (org_id, repository_id) on delete cascade
);
create index fork_comparisons_project_idx on fork_comparisons (org_id, project_id, created_at desc, id desc);
create index fork_comparisons_fork_idx on fork_comparisons (org_id, repository_id, created_at desc, id desc);
create unique index fork_comparisons_active_key on fork_comparisons (org_id, repository_id) where state in ('waiting', 'looking', 'reading');
create index fork_comparisons_created_by_idx on fork_comparisons (created_by) where created_by is not null;
create index fork_comparisons_started_by_idx on fork_comparisons (started_by) where started_by is not null;
alter table fork_comparisons enable row level security;
alter table fork_comparisons force row level security;
create policy org_isolation on fork_comparisons
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on fork_comparisons as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on fork_comparisons as permissive for select to nexgile_backup using (true);
create policy area_limit on fork_comparisons as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table fork_comparison_items (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  comparison_id uuid not null,
  position integer not null check (position >= 1),
  document_id uuid,
  area text check (char_length(area) <= 4096),
  verdict text not null check (verdict in ('same', 'different', 'missing', 'only', 'unknown')),
  cause text check (cause in ('fork', 'base', 'both')),
  reason text check (char_length(reason) between 1 and 60),
  files_same integer not null default 0 check (files_same >= 0),
  files_changed integer not null default 0 check (files_changed >= 0),
  files_missing integer not null default 0 check (files_missing >= 0),
  files_only integer not null default 0 check (files_only >= 0),
  pairs jsonb not null default '[]'::jsonb check (jsonb_typeof(pairs) = 'array' and octet_length(pairs::text) <= 8388608),
  places jsonb not null default '[]'::jsonb check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 1048576),
  more_places integer not null default 0 check (more_places >= 0),
  digest text check (digest ~ '^[0-9a-f]{64}$'),
  state text check (state in ('waiting', 'reading', 'done', 'failed')),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  error text check (char_length(error) between 1 and 80),
  findings jsonb not null default '[]'::jsonb check (jsonb_typeof(findings) = 'array' and octet_length(findings::text) <= 1048576),
  suggestion_id uuid,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  cost_before_usd numeric(12, 6) not null default 0 check (cost_before_usd >= 0),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((document_id is null) <> (area is null)),
  check ((reason is not null) = (verdict = 'unknown')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, comparison_id) references fork_comparisons (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index fork_comparison_items_comparison_idx on fork_comparison_items (org_id, comparison_id, position);
create index fork_comparison_items_project_idx on fork_comparison_items (org_id, project_id);
create index fork_comparison_items_document_idx on fork_comparison_items (org_id, document_id) where document_id is not null;
create index fork_comparison_items_agent_job_idx on fork_comparison_items (agent_job_id) where agent_job_id is not null;
alter table fork_comparison_items enable row level security;
alter table fork_comparison_items force row level security;
create policy org_isolation on fork_comparison_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on fork_comparison_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on fork_comparison_items as permissive for select to nexgile_backup using (true);
create policy area_limit on fork_comparison_items as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
