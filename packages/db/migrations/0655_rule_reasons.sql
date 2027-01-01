-- SOU-5 (#2255): which tickets and change requests are the reasons of a project's rules, for all of them at once
-- (apps/platform-api/src/specs/rule-reasons, docs/specs/rule-evidence.md#why-the-rules-are-as-they-are).
--
-- rule_reason_checks: the comparison of a project, one at most. state: `reading` (what was asked for is gathered: tickets,
-- change requests in Knowledge, merged work), `running` (agents compare), `paused` (pause: why), `stopped` (by a person),
-- `done`. error: the code behind a pause. budget_usd: what its agent jobs may cost in all; spent_usd: what they cost.
-- failures: how many of the last jobs failed one after another. follows: it compares new tickets and changed rules by itself.
-- read_key: a hash of what there was to compare when it was read, to know whether something is new. reading: counts up with
-- each reading, so that an older job of one ends. turn: which step of the reading is next.
--
-- rule_reason_repositories: how far the history of a repository was read: from the head down to commit_sha of the time before.
--
-- rule_wishes: what somebody asked for. `ticket`: a copied ticket, whose words stay in tracker_items; `request`: an entry of a file
-- of Knowledge, by its number or heading; `change`: merged work of a repository. title and text of the last two are kept without
-- names, contact data and secrets. digest: of the words that are compared. named: the tickets that a change names (`SHP-77`,
-- `#12`); one that names a ticket of the project gives it its commits and files, and is no wish of its own (is_part). files:
-- the paths that a change touched. gone_at: the ticket is not over there any more, or the file does not have the entry.
--
-- rule_reason_rules: a rule that was compared. text_key and evidence_key: its words and its lines of code then. commits: what
-- the history says of its lines: commits, and `ticket:SHP-77` and `request:12` that these name; null: nobody asked.
-- since: the day of the newest of them. tries: how often an agent was asked in vain.
--
-- rule_reason_pairs: a rule and a wish that may be its reason. score: how near they are without a model. fit: 0 to 100 by an
-- agent, which is asked while it waits. words, files, lines, days, quote: why. decision: what a person said, which counts more
-- than any number and is never asked again; source_id: the source of the rule that this made.
--
-- rule_reason_jobs: the agent jobs of a comparison: the rules that each reads and what it cost.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Everything goes with the project; a pair with its rule and its wish.
-- Expand only.
create table rule_reason_checks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  state text not null check (state in ('reading', 'running', 'paused', 'stopped', 'done')),
  pause text check (pause in ('budget', 'daily_limit', 'failures', 'agent_unavailable')),
  error text check (char_length(error) between 1 and 80),
  budget_usd numeric(12, 2) not null check (budget_usd > 0),
  spent_usd numeric(14, 6) not null default 0 check (spent_usd >= 0),
  failures integer not null default 0 check (failures >= 0),
  follows boolean not null default false,
  read_key text check (char_length(read_key) <= 64),
  read_at timestamptz,
  reading integer not null default 1 check (reading >= 1),
  turn text not null default 'tickets' check (turn in ('tickets', 'requests', 'changes', 'lines', 'over')),
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  ended_at timestamptz,
  updated_at timestamptz not null,
  check ((pause is not null) = (state = 'paused')),
  check ((ended_at is not null) = (state = 'done')),
  unique (org_id, id),
  unique (org_id, project_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index rule_reason_checks_started_by_idx on rule_reason_checks (started_by) where started_by is not null;
create index rule_reason_checks_follows_idx on rule_reason_checks (org_id, id) where follows;
alter table rule_reason_checks enable row level security;
alter table rule_reason_checks force row level security;
create policy org_isolation on rule_reason_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_reason_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_reason_checks as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_reason_checks as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_reason_repositories (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'reading', 'requests', 'read', 'failed')),
  error text check (char_length(error) between 1 and 80),
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  head_sha text check (head_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  cursor_sha text check (cursor_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  cursor_skip integer not null default 0 check (cursor_skip >= 0),
  requests_cursor text check (char_length(requests_cursor) <= 8192),
  people jsonb not null default '[]'::jsonb check (jsonb_typeof(people) = 'array' and octet_length(people::text) <= 2097152),
  read_at timestamptz,
  updated_at timestamptz not null,
  check ((error is not null) = (state = 'failed')),
  unique (org_id, id),
  unique (org_id, repository_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create index rule_reason_repositories_project_idx on rule_reason_repositories (org_id, project_id);
alter table rule_reason_repositories enable row level security;
alter table rule_reason_repositories force row level security;
create policy org_isolation on rule_reason_repositories
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_reason_repositories as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_reason_repositories as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_reason_repositories as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_wishes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  kind text not null check (kind in ('ticket', 'request', 'change')),
  tracker_item_id uuid,
  file_id uuid,
  repository_id uuid,
  -- Of a request its number or heading, of a change its commit: what it is found again by.
  key text not null check (char_length(key) between 1 and 700),
  name text not null check (char_length(name) between 1 and 500),
  title text not null default '' check (char_length(title) <= 300),
  body text not null default '' check (char_length(body) <= 8000),
  section text check (char_length(section) <= 500),
  outcome text not null check (outcome in ('done', 'open', 'dropped')),
  asked_on date,
  done_on date,
  digest text not null check (digest ~ '^[0-9a-f]{32}$'),
  request_number bigint check (request_number > 0),
  url text check (char_length(url) <= 8000),
  named text[] not null default '{}' check (cardinality(named) <= 20),
  files text[] not null default '{}' check (cardinality(files) <= 200),
  is_part boolean not null default false,
  gone_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((tracker_item_id is not null) = (kind = 'ticket')),
  check ((file_id is not null) = (kind = 'request')),
  check ((repository_id is not null) = (kind = 'change')),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, tracker_item_id) references tracker_items (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete cascade
);
create unique index rule_wishes_ticket_key on rule_wishes (org_id, project_id, tracker_item_id) where tracker_item_id is not null;
create unique index rule_wishes_request_key on rule_wishes (org_id, project_id, file_id, md5(key)) where file_id is not null;
create unique index rule_wishes_change_key on rule_wishes (org_id, repository_id, key) where repository_id is not null;
create index rule_wishes_kind_idx on rule_wishes (org_id, project_id, kind) where not is_part;
create index rule_wishes_ticket_idx on rule_wishes (org_id, tracker_item_id) where tracker_item_id is not null;
create index rule_wishes_file_idx on rule_wishes (org_id, file_id) where file_id is not null;
alter table rule_wishes enable row level security;
alter table rule_wishes force row level security;
create policy org_isolation on rule_wishes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_wishes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_wishes as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_wishes as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table rule_reason_rules (
  rule_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  text_key text not null check (char_length(text_key) <= 64),
  evidence_key text check (char_length(evidence_key) <= 64),
  commits text[] check (cardinality(commits) <= 100),
  since date,
  tries smallint not null default 0 check (tries >= 0),
  ranked_at timestamptz,
  looked_at timestamptz,
  unique (org_id, rule_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index rule_reason_rules_project_idx on rule_reason_rules (org_id, project_id);
create index rule_reason_rules_document_idx on rule_reason_rules (org_id, document_id);
alter table rule_reason_rules enable row level security;
alter table rule_reason_rules force row level security;
create policy org_isolation on rule_reason_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_reason_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_reason_rules as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_reason_rules as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));

create table rule_reason_pairs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  rule_id uuid not null,
  wish_id uuid not null,
  score real not null check (score between 0 and 1),
  fit smallint check (fit between 0 and 100),
  -- An agent is asked about it: it was never read, or one of both has other words now.
  waits boolean not null default true,
  words text[] not null default '{}' check (cardinality(words) <= 12),
  -- `<the project's connection of the repository>:<path>`
  files text[] not null default '{}' check (cardinality(files) <= 10),
  lines boolean not null default false,
  days integer,
  quote text check (char_length(quote) between 1 and 500),
  -- The source of the rule that keeping it wrote.
  source_id uuid,
  -- The words of both when they were compared.
  rule_key text not null check (char_length(rule_key) <= 64),
  wish_digest text not null check (wish_digest ~ '^[0-9a-f]{32}$'),
  decision text check (decision in ('kept', 'refused')),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((decided_at is not null) = (decision is not null)),
  unique (org_id, id),
  unique (org_id, rule_id, wish_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references feature_rules (org_id, id) on delete cascade,
  foreign key (org_id, wish_id) references rule_wishes (org_id, id) on delete cascade,
  foreign key (source_id) references requirement_sources (id) on delete set null
);
create index rule_reason_pairs_waits_idx on rule_reason_pairs (org_id, project_id, rule_id) where waits;
create index rule_reason_pairs_source_idx on rule_reason_pairs (source_id) where source_id is not null;
create index rule_reason_pairs_project_idx on rule_reason_pairs (org_id, project_id, fit);
create index rule_reason_pairs_document_idx on rule_reason_pairs (org_id, document_id);
create index rule_reason_pairs_wish_idx on rule_reason_pairs (org_id, wish_id);
create index rule_reason_pairs_decided_by_idx on rule_reason_pairs (decided_by) where decided_by is not null;
alter table rule_reason_pairs enable row level security;
alter table rule_reason_pairs force row level security;
create policy org_isolation on rule_reason_pairs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_reason_pairs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_reason_pairs as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_reason_pairs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));

create table rule_reason_jobs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  check_id uuid not null,
  agent_job_id uuid references agent_jobs (id) on delete set null,
  rule_ids uuid[] not null check (cardinality(rule_ids) between 1 and 100),
  chars integer not null check (chars >= 0),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  cost_usd numeric(14, 6) check (cost_usd >= 0),
  answered integer not null default 0 check (answered >= 0),
  error text check (char_length(error) between 1 and 80),
  created_at timestamptz not null,
  ended_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, check_id) references rule_reason_checks (org_id, id) on delete cascade
);
create index rule_reason_jobs_check_idx on rule_reason_jobs (org_id, check_id, ended_at);
create index rule_reason_jobs_project_idx on rule_reason_jobs (org_id, project_id);
create unique index rule_reason_jobs_agent_job_idx on rule_reason_jobs (agent_job_id) where agent_job_id is not null;
alter table rule_reason_jobs enable row level security;
alter table rule_reason_jobs force row level security;
create policy org_isolation on rule_reason_jobs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on rule_reason_jobs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on rule_reason_jobs as permissive for select to nexgile_backup using (true);
create policy area_limit on rule_reason_jobs as restrictive for select to nexgile_app using ((select public.area_open())
  or project_id <> all ((select array(select public.area_projects()))::uuid[]));
