-- PAS-1 (#2268): the work that is already done, read from the history of a project's code as a proposal of phases and finished
-- items (apps/platform-api/src/specs/past-work, docs/specs/work-items.md#the-work-that-is-already-done).
--
-- past_work: the reading of a project's history, one of each project: `collecting` (the repositories are read, no agent is
-- asked), `reading` (agents say what the work was), `phases`, `paused` (pause: why), `stopped` (by a person), `done`. error:
-- the code behind a pause. since: nothing from before this day is read. round: how often it was read; each time only what is
-- new. budget_usd: what its agent jobs may cost in all; spent_usd: what they cost. failures: how many of the last jobs failed
-- one after another. gather_share: how many items are left of one where a long list is put together. truncated: the oldest work was not read, there is too much of it.
--
-- past_work_repositories: a connected repository. head_sha: the commit whose history is read; cursor: where the next part
-- begins (null: at the head); commit_sha: up to where it was read before, since: from which day on. requests_cursor: where the
-- list of its pull requests goes on. people: the names in its commits, kept only while it is read, so that they can be taken
-- out of the texts. releases: its tags.
--
-- past_work_sources: a piece of merged work (kind `merge`: a merge or a squashed pull request; `commit`: a commit right on the
-- branch) or a finished ticket that is in the project's tracker (`ticket`). place: its order in the branch, a higher one is
-- newer. name and url: its pull request, where the host knows one, or the ticket. raw: its texts as they were written, without contact data and secrets; note: more words for the agent. Both are
-- cleared when it is read. bundle: the source that stands for all that are one piece of work. It ends in an item (item_id)
-- or is counted and not told (left_out says why); tries: how often an agent was asked about it in vain. Nobody who wrote or
-- merged it is named.
--
-- past_work_items: a finished item: its title, the feature that it made or changed (feature_name: a name that no feature of the
-- project has), the days of its first and last source. gathered: it was put together from smaller ones.
-- past_work_phases: a time with a name. past_work_jobs: the agent jobs: the step, what they were asked about and what it cost.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project, and a repository's with its connection.
-- Expand only.
create table past_work (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null default 'collecting' check (state in ('collecting', 'reading', 'phases', 'paused', 'stopped', 'done')),
  pause text check (pause in ('budget', 'daily_limit', 'failures', 'agent_unavailable')),
  error text check (char_length(error) between 1 and 80),
  since date,
  round integer not null default 1 check (round >= 1),
  budget_usd numeric(12, 2) not null check (budget_usd > 0),
  spent_usd numeric(14, 6) not null default 0 check (spent_usd >= 0),
  failures integer not null default 0 check (failures >= 0),
  truncated boolean not null default false,
  gather_share numeric(10, 8) check (gather_share > 0 and gather_share <= 1),
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((pause is not null) = (state = 'paused')),
  check ((ended_at is not null) = (state = 'done')),
  unique (org_id, id),
  unique (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index past_work_started_by_idx on past_work (started_by) where started_by is not null;
alter table past_work enable row level security;
alter table past_work force row level security;
create policy org_isolation on past_work
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table past_work_repositories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  past_work_id uuid not null,
  repository_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'reading', 'read', 'failed')),
  error text check (char_length(error) between 1 and 80),
  head_sha text check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  cursor_sha text check (cursor_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  cursor_skip integer not null default 0 check (cursor_skip >= 0),
  works_over boolean not null default false,
  requests_cursor text check (char_length(requests_cursor) between 1 and 4000),
  without_requests boolean not null default false,
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  since date,
  next_place integer not null default 0,
  people text[] not null default '{}',
  releases jsonb not null default '[]' check (jsonb_typeof(releases) = 'array'),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check ((error is not null) = (state = 'failed')),
  check (state <> 'read' or read_at is not null),
  unique (org_id, id),
  unique (org_id, repository_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, past_work_id) references past_work (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index past_work_repositories_work_idx on past_work_repositories (org_id, past_work_id);
create index past_work_repositories_project_idx on past_work_repositories (org_id, project_id);
alter table past_work_repositories enable row level security;
alter table past_work_repositories force row level security;
create policy org_isolation on past_work_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work_repositories as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work_repositories as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table past_work_phases (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  past_work_id uuid not null,
  name text not null check (char_length(name) between 1 and 80),
  from_at timestamptz not null,
  to_at timestamptz not null check (to_at >= from_at),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, past_work_id) references past_work (org_id, id) on delete cascade
);
create index past_work_phases_work_idx on past_work_phases (org_id, past_work_id, from_at);
create index past_work_phases_project_idx on past_work_phases (org_id, project_id);
alter table past_work_phases enable row level security;
alter table past_work_phases force row level security;
create policy org_isolation on past_work_phases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work_phases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work_phases as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work_phases as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table past_work_items (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  past_work_id uuid not null,
  phase_id uuid,
  title text not null check (char_length(title) between 1 and 200),
  feature_id uuid,
  feature_name text check (char_length(feature_name) between 1 and 400),
  from_at timestamptz not null,
  to_at timestamptz not null check (to_at >= from_at),
  gathered boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, past_work_id) references past_work (org_id, id) on delete cascade,
  foreign key (org_id, phase_id) references past_work_phases (org_id, id) on delete set null (phase_id),
  foreign key (org_id, feature_id) references spec_documents (org_id, id) on delete set null (feature_id)
);
create index past_work_items_work_idx on past_work_items (org_id, past_work_id, from_at, id);
create index past_work_items_phase_idx on past_work_items (org_id, phase_id);
create index past_work_items_feature_idx on past_work_items (org_id, feature_id) where feature_id is not null;
create index past_work_items_project_idx on past_work_items (org_id, project_id);
alter table past_work_items enable row level security;
alter table past_work_items force row level security;
create policy org_isolation on past_work_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work_items as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work_items as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table past_work_sources (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  past_work_id uuid not null,
  past_work_repository_id uuid,
  tracker_item_id uuid,
  kind text not null check (kind in ('merge', 'commit', 'ticket')),
  sha text check (sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  place integer not null default 0,
  at timestamptz not null,
  title text not null default '' check (char_length(title) <= 200),
  note text not null default '' check (char_length(note) <= 600),
  raw jsonb check (jsonb_typeof(raw) = 'object' and octet_length(raw::text) <= 65536),
  request_number integer check (request_number > 0),
  name text check (char_length(name) between 1 and 260),
  url text check (char_length(url) between 1 and 8000),
  tickets text[] not null default '{}' check (cardinality(tickets) <= 10),
  files text[] not null default '{}' check (cardinality(files) <= 40),
  bundle uuid,
  item_id uuid,
  left_out text check (left_out in ('versions', 'formatting', 'typo', 'upkeep', 'joins', 'taken_back', 'says_nothing', 'empty', 'hidden')),
  tries smallint not null default 0 check (tries >= 0),
  created_at timestamptz not null default now(),
  check ((kind = 'ticket') = (past_work_repository_id is null)),
  check ((sha is null) = (kind = 'ticket')),
  check (item_id is null or left_out is null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, past_work_id) references past_work (org_id, id) on delete cascade,
  foreign key (org_id, past_work_repository_id) references past_work_repositories (org_id, id) on delete cascade,
  foreign key (org_id, tracker_item_id) references tracker_items (org_id, id) on delete set null (tracker_item_id),
  foreign key (org_id, item_id) references past_work_items (org_id, id) on delete set null (item_id)
);
create unique index past_work_sources_sha_key on past_work_sources (org_id, past_work_repository_id, sha);
create unique index past_work_sources_ticket_key on past_work_sources (org_id, tracker_item_id, past_work_id) where tracker_item_id is not null;
create index past_work_sources_waiting_idx on past_work_sources (org_id, past_work_id, at desc, id) where item_id is null and left_out is null;
create index past_work_sources_left_idx on past_work_sources (org_id, past_work_id, at desc, id) where left_out is not null;
create index past_work_sources_item_idx on past_work_sources (org_id, item_id) where item_id is not null;
create index past_work_sources_bundle_idx on past_work_sources (org_id, bundle) where bundle is not null;
create index past_work_sources_work_idx on past_work_sources (org_id, past_work_id);
create index past_work_sources_project_idx on past_work_sources (org_id, project_id);
alter table past_work_sources enable row level security;
alter table past_work_sources force row level security;
create policy org_isolation on past_work_sources
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work_sources as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work_sources as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table past_work_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  past_work_id uuid not null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  step text not null check (step in ('read', 'gather', 'phases')),
  subject_ids uuid[] not null check (cardinality(subject_ids) between 1 and 400),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) check (cost_usd >= 0),
  answered integer not null default 0 check (answered >= 0),
  error text check (char_length(error) between 1 and 80),
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, past_work_id) references past_work (org_id, id) on delete cascade
);
create index past_work_jobs_work_idx on past_work_jobs (org_id, past_work_id, ended_at);
create index past_work_jobs_project_idx on past_work_jobs (org_id, project_id);
create unique index past_work_jobs_agent_job_idx on past_work_jobs (agent_job_id) where agent_job_id is not null;
alter table past_work_jobs enable row level security;
alter table past_work_jobs force row level security;
create policy org_isolation on past_work_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on past_work_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on past_work_jobs as permissive for select to nexgile_backup using (true);
create policy area_limit on past_work_jobs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
