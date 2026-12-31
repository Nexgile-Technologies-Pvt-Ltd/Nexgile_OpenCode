-- SCN-2 (#2357): searches of whole repositories (apps/platform-api/src/security/search, docs/cloud/code-searches.md). The first kind looks for
-- weaknesses; SCN-5 adds others on the same tables.
--
-- workspaces.kind `search_agent`: the workspace in which one repository is searched. It holds that repository alone and no secret, reaches the model and the Git
-- host and nothing else, and nobody connects to it.
--
-- code_search_settings: what a repository is searched for by itself. at_night: what changed, each night; each_month: all of it; before_version: what changed, when a
-- branch that fits `version_branches` gets a push. limit_usd: the most that a search costs that a person starts or that reads everything; night_limit_usd: one that begins by itself and
-- reads what changed. notes: what the team tells the search. version_due_*: the push for which a search is still to begin. version: which state a person saw.
--
-- code_searches: one search. commit_sha: what it reads, the same from its first step to its last, however long it stands still. since_sha: only what changed since then
-- (scope `changed`). step: what is done next (`survey`: a program lists what is there; `targets`: an agent says what is worth attacking; `follow`: agents read
-- part by part; `disprove`: others try to disprove; `write`: the list of findings gets what holds). status `stopping`: a person stopped it, and the parts at
-- work come to their end. holder, held_until: which copy of the service works on it, and until when nobody else takes it. facts: numbers of the survey. picture: what
-- the program is, for the later questions. estimate_usd: what was said before it began; expected_usd: what is expected now. day_cost_usd: what of cost_usd was spent on `day`
-- (UTC), for the organisation's limit of a day. worked_ms: how long it worked, without the
-- time it stood still. not_read: parts that nobody read, each with why. counts: what came out.
--
-- code_search_parts: the pieces of the steps `targets`, `follow` and `disprove`. rank: which one comes first. files: what of the repository it is about, with
-- the lines that a program marked. claims: what is to be disproved. answer: what the agent said, its claims without keys and passwords. asked: how often it was asked anew, a part
-- of the number under which the runner knows the question. max_cost_usd: the most that the question at work can still cost.
--
-- Parts quote single lines of the code. They are what a search goes on with, and go when the next one of the repository begins, or after a month. Tenant convention: org_id, row-level security enabled and
-- forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting with org_id. Everything goes with its repository. Expand only.
alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent', 'review_agent', 'environment_build', 'thread', 'search_agent')) not valid;
alter table workspaces validate constraint workspaces_kind_check;

create table code_search_settings (
  org_id uuid not null,
  repository_id uuid not null,
  search text not null check (search ~ '^[a-z][a-z0-9_]{0,39}$'),
  at_night boolean not null default false,
  each_month boolean not null default false,
  before_version boolean not null default false,
  version_branches text not null default 'release/*' check (char_length(version_branches) between 1 and 200),
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  limit_usd numeric(10, 2) not null check (limit_usd > 0),
  night_limit_usd numeric(10, 2) not null check (night_limit_usd > 0),
  notes text check (char_length(notes) between 1 and 20000),
  next_at timestamptz,
  version_due_at timestamptz,
  version_due_branch text check (char_length(version_due_branch) between 1 and 255),
  version integer not null default 1 check (version >= 1),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null default now(),
  primary key (org_id, repository_id, search),
  check ((version_due_at is null) = (version_due_branch is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create index code_search_settings_person_idx on code_search_settings (changed_by) where changed_by is not null;
create index code_search_settings_next_idx on code_search_settings (next_at) where next_at is not null;
create index code_search_settings_version_idx on code_search_settings (version_due_at) where version_due_at is not null;
alter table code_search_settings enable row level security;
alter table code_search_settings force row level security;
create policy org_isolation on code_search_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_search_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_search_settings as permissive for select to nexgile_backup using (true);
create policy guest_limit on code_search_settings as restrictive for select to nexgile_app using ((select public.guest_open()));

create table code_searches (
  org_id uuid not null,
  id uuid not null,
  repository_id uuid not null,
  search text not null check (search ~ '^[a-z][a-z0-9_]{0,39}$'),
  scope text not null check (scope in ('all', 'changed')),
  trigger text not null check (trigger in ('person', 'token', 'night', 'month', 'version')),
  requested_by uuid references users (id) on delete set null,
  branch text not null check (char_length(branch) between 1 and 255),
  commit_sha text check (commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  since_sha text check (since_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'),
  status text not null check (status in ('queued', 'running', 'stopping', 'stopped', 'completed', 'failed')),
  step text not null default 'survey' check (step in ('survey', 'targets', 'follow', 'disprove', 'write')),
  reason text check (reason ~ '^[a-z][a-z_]{0,59}$'),
  tries smallint not null default 0 check (tries between 0 and 1000),
  taken_over smallint not null default 0 check (taken_over between 0 and 1000),
  holder uuid,
  held_until timestamptz,
  waits_until timestamptz,
  workspace_id uuid references workspaces (id) on delete set null,
  limit_usd numeric(10, 2) not null check (limit_usd > 0),
  estimate_usd numeric(10, 4) check (estimate_usd >= 0),
  expected_usd numeric(10, 4) check (expected_usd >= 0),
  cost_usd numeric(10, 4) not null default 0 check (cost_usd >= 0),
  day date,
  day_cost_usd numeric(10, 4) not null default 0 check (day_cost_usd >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  model text check (char_length(model) between 1 and 200),
  facts jsonb check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 262144),
  picture jsonb check (jsonb_typeof(picture) = 'object' and octet_length(picture::text) <= 65536),
  notes text check (char_length(notes) between 1 and 45000),
  counts jsonb not null default '{}' check (jsonb_typeof(counts) = 'object' and octet_length(counts::text) <= 4096),
  not_read jsonb not null default '[]' check (jsonb_typeof(not_read) = 'array' and octet_length(not_read::text) <= 262144),
  worked_ms bigint not null default 0 check (worked_ms >= 0),
  created_at timestamptz not null,
  started_at timestamptz,
  begun_at timestamptz,
  updated_at timestamptz not null,
  finished_at timestamptz,
  primary key (org_id, id),
  check ((status in ('completed', 'failed')) = (finished_at is not null)),
  check ((holder is null) = (held_until is null)),
  foreign key (org_id, repository_id) references repositories (org_id, id) on delete cascade
);
create unique index code_searches_open_idx on code_searches (org_id, repository_id, search) where status in ('queued', 'running', 'stopping');
create index code_searches_repository_idx on code_searches (org_id, repository_id, search, created_at desc, id desc);
create index code_searches_list_idx on code_searches (org_id, created_at desc, id desc);
create index code_searches_held_idx on code_searches (updated_at) where status in ('queued', 'running', 'stopping');
create index code_searches_workspace_idx on code_searches (workspace_id) where workspace_id is not null;
create index code_searches_person_idx on code_searches (requested_by) where requested_by is not null;
alter table code_searches enable row level security;
alter table code_searches force row level security;
create policy org_isolation on code_searches
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_searches as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_searches as permissive for select to nexgile_backup using (true);
create policy guest_limit on code_searches as restrictive for select to nexgile_app using ((select public.guest_open()));

create table code_search_parts (
  org_id uuid not null,
  search_id uuid not null,
  step text not null check (step in ('targets', 'follow', 'disprove')),
  n integer not null check (n >= 1),
  rank integer not null,
  title text not null check (char_length(title) between 1 and 1100),
  places integer not null default 0 check (places >= 0),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  files jsonb not null default '[]' check (jsonb_typeof(files) = 'array' and octet_length(files::text) <= 2097152),
  look text check (char_length(look) between 1 and 400),
  claims jsonb check (jsonb_typeof(claims) = 'object' and octet_length(claims::text) <= 2097152),
  status text not null default 'waits' check (status in ('waits', 'works', 'done', 'not_read')),
  reason text check (reason ~ '^[a-z][a-z_]{0,59}$'),
  tries smallint not null default 0 check (tries between 0 and 1000),
  asked smallint not null default 0 check (asked between 0 and 1000),
  answer jsonb check (jsonb_typeof(answer) = 'object' and octet_length(answer::text) <= 4194304),
  found integer not null default 0 check (found >= 0),
  expected_usd numeric(10, 4) not null default 0 check (expected_usd >= 0),
  max_cost_usd numeric(10, 4) not null default 0 check (max_cost_usd >= 0),
  cost_usd numeric(10, 4) not null default 0 check (cost_usd >= 0),
  started_at timestamptz,
  ended_at timestamptz,
  primary key (org_id, search_id, step, n),
  check ((status in ('done', 'not_read')) = (ended_at is not null)),
  foreign key (org_id, search_id) references code_searches (org_id, id) on delete cascade
);
alter table code_search_parts enable row level security;
alter table code_search_parts force row level security;
create policy org_isolation on code_search_parts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on code_search_parts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on code_search_parts as permissive for select to nexgile_backup using (true);
create policy guest_limit on code_search_parts as restrictive for select to nexgile_app using ((select public.guest_open()));
