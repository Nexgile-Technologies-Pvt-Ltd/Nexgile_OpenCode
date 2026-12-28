-- OLD-2 (#1947): which code of an old system is about the business and which only serves the machine
-- (apps/platform-api/src/specs/code-sorts, docs/specs/business-or-technical.md).
--
-- code_sorts: one sorting of some repositories of a project: `draft` (the code is cut into pieces, nothing was spent),
-- `running`, `paused` (pause: why), `stopped` (by a person), `done`. error: the code behind a pause. budget_usd: what its
-- agent jobs may cost in all; spent_usd: what they cost. failures: how many of the last jobs failed one after another.
--
-- code_sort_repositories: a repository of a sorting; it is in one sorting at most. state: whether its code is cut into
-- pieces. commit_sha: the commit whose files are read, or were. files: those with code, unreadable: of them the ones that
-- could not be read. truncated: more files than one sorting takes.
--
-- code_sort_files: a file with code at the commit it was read at; it is read again when blob_sha is another one. reason:
-- why it has no pieces (`hidden`: .nexgileignore keeps it from agents; `not_code`: its lines say that it is no code).
--
-- code_sort_pieces: a paragraph, function or step of a file, never its text. words_hash: SHA-256 of what it says without
-- the columns and spacing that say nothing, so that a piece keeps its kind when it moves. like_name: what alike pieces are
-- called. file_id null: its file has it no more, and the reading at work looks for its new place. What the first two agents
-- and the third said is in first_, second_ and third_, with how often each was asked in vain. kind: what the piece is,
-- once two agents, the third or a person settled it; `person`: nobody but a person can.
--
-- code_sort_jobs: the agent jobs of a sorting: the look, the pieces it reads and what it cost.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project, and a repository's with its connection.
-- Expand only.
create table code_sorts (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null default 'draft' check (state in ('draft', 'running', 'paused', 'stopped', 'done')),
  pause text check (pause in ('budget', 'daily_limit', 'failures', 'agent_unavailable')),
  error text check (char_length(error) between 1 and 80),
  budget_usd numeric(12, 2) check (budget_usd > 0),
  spent_usd numeric(14, 6) not null default 0 check (spent_usd >= 0),
  failures integer not null default 0 check (failures >= 0),
  created_by uuid references users (id) on delete set null,
  started_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ended_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((pause is not null) = (state = 'paused')),
  check ((ended_at is not null) = (state = 'done')),
  check (state = 'draft' or budget_usd is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index code_sorts_project_idx on code_sorts (org_id, project_id, created_at desc, id desc);
create index code_sorts_created_by_idx on code_sorts (created_by) where created_by is not null;
create index code_sorts_started_by_idx on code_sorts (started_by) where started_by is not null;
alter table code_sorts enable row level security;
alter table code_sorts force row level security;
create policy org_isolation on code_sorts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_sorts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_sorts as permissive for select to nexgile_backup using (true);
create policy area_limit on code_sorts as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table code_sort_repositories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sort_id uuid not null,
  repository_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'reading', 'read', 'failed')),
  error text check (char_length(error) between 1 and 80),
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  files integer not null default 0 check (files >= 0),
  unreadable integer not null default 0 check (unreadable >= 0),
  truncated boolean not null default false,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check ((error is not null) = (state = 'failed')),
  check (state not in ('reading', 'read') or commit_sha is not null),
  unique (org_id, id),
  unique (org_id, repository_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sort_id) references code_sorts (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index code_sort_repositories_sort_idx on code_sort_repositories (org_id, sort_id);
create index code_sort_repositories_project_idx on code_sort_repositories (org_id, project_id);
alter table code_sort_repositories enable row level security;
alter table code_sort_repositories force row level security;
create policy org_isolation on code_sort_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_sort_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_sort_repositories as permissive for select to nexgile_backup using (true);
create policy area_limit on code_sort_repositories as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table code_sort_files (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sort_repository_id uuid not null,
  path text collate "C" not null check (char_length(path) between 1 and 4096),
  blob_sha text not null check (blob_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  commit_sha text not null check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  reason text check (reason in ('too_large', 'no_text', 'hidden', 'not_code')),
  read_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sort_repository_id) references code_sort_repositories (org_id, id) on delete cascade
);
create unique index code_sort_files_path_key on code_sort_files (org_id, sort_repository_id, md5(path));
create index code_sort_files_project_idx on code_sort_files (org_id, project_id);
alter table code_sort_files enable row level security;
alter table code_sort_files force row level security;
create policy org_isolation on code_sort_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_sort_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_sort_files as permissive for select to nexgile_backup using (true);
create policy area_limit on code_sort_files as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table code_sort_pieces (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sort_id uuid not null,
  sort_repository_id uuid not null,
  file_id uuid,
  ordinal integer not null check (ordinal >= 1),
  unit text not null check (char_length(unit) between 1 and 20),
  name text not null check (char_length(name) between 1 and 200),
  like_name text not null default '' check (char_length(like_name) <= 200),
  part_nth integer check (part_nth >= 1),
  part_of integer check (part_of >= part_nth),
  line_from integer not null check (line_from >= 1),
  line_to integer not null check (line_to >= line_from),
  code_lines integer not null check (code_lines >= 0),
  chars integer not null check (chars >= 0),
  words_hash text not null check (words_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'waiting' check (state in ('waiting', 'person', 'settled')),
  kind text check (kind in ('business', 'technical', 'mixed')),
  settled_by text check (settled_by in ('two', 'three', 'person')),
  first_kind text check (first_kind in ('business', 'technical', 'mixed')),
  first_why text check (char_length(first_why) between 1 and 300),
  first_tries smallint not null default 0 check (first_tries >= 0),
  second_kind text check (second_kind in ('business', 'technical', 'mixed')),
  second_why text check (char_length(second_why) between 1 and 300),
  second_tries smallint not null default 0 check (second_tries >= 0),
  third_kind text check (third_kind in ('business', 'technical', 'mixed')),
  third_why text check (char_length(third_why) between 1 and 300),
  third_sure boolean,
  third_tries smallint not null default 0 check (third_tries >= 0),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check ((part_nth is null) = (part_of is null)),
  check ((kind is not null) = (state = 'settled')),
  check ((settled_by is not null) = (state = 'settled')),
  check ((first_kind is null) = (first_why is null)),
  check ((second_kind is null) = (second_why is null)),
  check ((third_kind is null) = (third_why is null) and (third_kind is null) = (third_sure is null)),
  check ((decided_at is not null) = (settled_by is not distinct from 'person')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sort_id) references code_sorts (org_id, id) on delete cascade,
  foreign key (org_id, sort_repository_id) references code_sort_repositories (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references code_sort_files (org_id, id) on delete set null (file_id)
);
create index code_sort_pieces_file_idx on code_sort_pieces (org_id, file_id, ordinal);
create index code_sort_pieces_state_idx on code_sort_pieces (org_id, sort_id, state);
create index code_sort_pieces_words_idx on code_sort_pieces (org_id, sort_id, words_hash);
create index code_sort_pieces_like_idx on code_sort_pieces (org_id, sort_id, like_name) where like_name <> '';
create index code_sort_pieces_repository_idx on code_sort_pieces (org_id, sort_repository_id);
create index code_sort_pieces_project_idx on code_sort_pieces (org_id, project_id);
create index code_sort_pieces_decided_by_idx on code_sort_pieces (decided_by) where decided_by is not null;
alter table code_sort_pieces enable row level security;
alter table code_sort_pieces force row level security;
create policy org_isolation on code_sort_pieces
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_sort_pieces as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_sort_pieces as permissive for select to nexgile_backup using (true);
create policy area_limit on code_sort_pieces as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table code_sort_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  sort_id uuid not null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  look smallint not null check (look between 1 and 3),
  piece_ids uuid[] not null check (cardinality(piece_ids) between 1 and 200),
  chars integer not null check (chars >= 0),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) check (cost_usd >= 0),
  answered integer not null default 0 check (answered >= 0),
  error text check (char_length(error) between 1 and 80),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, sort_id) references code_sorts (org_id, id) on delete cascade
);
create index code_sort_jobs_sort_idx on code_sort_jobs (org_id, sort_id, ended_at);
create index code_sort_jobs_project_idx on code_sort_jobs (org_id, project_id);
create unique index code_sort_jobs_agent_job_idx on code_sort_jobs (agent_job_id) where agent_job_id is not null;
alter table code_sort_jobs enable row level security;
alter table code_sort_jobs force row level security;
create policy org_isolation on code_sort_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_sort_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_sort_jobs as permissive for select to nexgile_backup using (true);
create policy area_limit on code_sort_jobs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
