-- JSY-1.1 (#1087): tickets read from the organisation's Jira (apps/platform-api/src/trackers, docs/specs/jira.md).
--
-- tracker_projects: a project of the tracker that is copied into a Specs project, through a connection of
-- knowledge_connections. `address` and `key` stay when the connection goes, so a ticket still leads to its page.
-- `config` holds the own fields a person picked, `shape` the names of the types, statuses, fields and links as the last run
-- read them. `state`: `active`, `paused`, `connection_paused`, `disconnected` (the copy stays as it was) or `removing` (a
-- job takes the tickets away). `changed_since` is when the last good run began: the next one asks for later changes only.
-- `seen` tickets were visible to the account at `checked_at`.
--
-- tracker_runs: one reading of such a project. `phase` and `after_id` are the bookmark: everything up to that ticket is
-- stored, and `page_token` is the tracker's own name of the place (it opens nothing without the credential). `step` goes
-- up with each job of the run and `holder` names the job that may write for it, so two workers never both do. One open run
-- per project. A run that did not end well is gone on with by the next one from its bookmark; `began_at` is when the first
-- of such a chain began.
--
-- tracker_items: a ticket as it was last read. What a ticket says is text from outside. People are names only. `digest`
-- is of everything that is stored of it: a ticket that did not change is not written again. `state`: `here`, or `gone`
-- when the tracker does not show it in this project any more. `left_out` says why the text is not here: it held a secret,
-- or personal data that the organisation's policy refuses.
--
-- People: asked_by and created_by become null when the person is deleted. Tenant convention: org_id, row-level security
-- enabled and forced, the org_isolation, platform_roles and backup_read policies, keys starting with org_id. Everything
-- goes with the Specs project, or with the organisation. Expand only: new tables.
create table tracker_projects (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  connection_id uuid,
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  address text not null check (char_length(address) between 1 and 1000),
  external_id text not null check (char_length(external_id) between 1 and 100),
  key text not null check (char_length(key) between 1 and 255),
  name text not null check (char_length(name) between 1 and 255),
  state text not null default 'active' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  config jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and octet_length(config::text) <= 65536),
  shape jsonb not null default '{}'::jsonb check (jsonb_typeof(shape) = 'object' and octet_length(shape::text) <= 8388608),
  changed_since timestamptz,
  full_at timestamptz,
  checked_at timestamptz,
  seen integer check (seen >= 0),
  read_at timestamptz,
  next_read_at timestamptz,
  asked_at timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete set null (connection_id)
);
-- The same project of the tracker once for each Specs project; one that is being removed does not count.
create unique index tracker_projects_once on tracker_projects (org_id, project_id, address, external_id) where state <> 'removing';
create index tracker_projects_connection on tracker_projects (org_id, connection_id) where connection_id is not null;
create index tracker_projects_due on tracker_projects (next_read_at) where next_read_at is not null;
alter table tracker_projects enable row level security;
alter table tracker_projects force row level security;
create policy org_isolation on tracker_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_projects as permissive for select to nexgile_backup using (true);

create table tracker_runs (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  kind text not null check (kind in ('full', 'changes')),
  -- `running`, then `done`, `failed` or `stopped`.
  state text not null default 'running' check (state ~ '^[a-z][a-z0-9_]{0,39}$'),
  phase text not null default 'preparing' check (phase ~ '^[a-z][a-z0-9_]{0,39}$'),
  step integer not null default 1 check (step >= 1),
  holder text check (char_length(holder) <= 100),
  -- The tickets that changed since; null: every ticket.
  since timestamptz,
  after_id bigint,
  page_token text check (char_length(page_token) <= 5000),
  -- Whether it ends with a look for tickets that are missing or gone.
  checks boolean not null default true,
  expected integer check (expected >= 0),
  read integer not null default 0,
  added integer not null default 0,
  changed integer not null default 0,
  unchanged integer not null default 0,
  gone integer not null default 0,
  refused integer not null default 0,
  -- Ids the look has counted so far.
  counted integer not null default 0,
  -- Tries in a row that came to nothing.
  failures integer not null default 0,
  waiting_code text check (waiting_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  next_step_at timestamptz not null,
  error_code text check (error_code ~ '^[a-z][a-z0-9_]{0,59}$'),
  asked_by uuid references users (id) on delete set null,
  began_at timestamptz not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);
create unique index tracker_runs_open on tracker_runs (org_id, tracker_id) where finished_at is null;
create index tracker_runs_tracker on tracker_runs (org_id, tracker_id, started_at desc);
create index tracker_runs_lost on tracker_runs (next_step_at) where finished_at is null;
alter table tracker_runs enable row level security;
alter table tracker_runs force row level security;
create policy org_isolation on tracker_runs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_runs as permissive for select to nexgile_backup using (true);

create table tracker_items (
  id uuid not null,
  org_id uuid not null references organizations (id) on delete cascade,
  tracker_id uuid not null,
  -- The ticket's own id in the tracker, which it keeps when its key changes.
  external_id bigint not null,
  key text not null check (char_length(key) between 1 and 255),
  -- The number in the key, by which people order tickets.
  number bigint,
  title text not null check (char_length(title) between 1 and 500),
  type_id text not null check (char_length(type_id) <= 100),
  status_id text not null check (char_length(status_id) <= 100),
  type text not null check (char_length(type) <= 255),
  status text not null check (char_length(status) <= 255),
  category text check (category in ('todo', 'doing', 'done')),
  parent_key text check (char_length(parent_key) between 1 and 255),
  body text not null default '' check (char_length(body) <= 100000),
  left_out text check (left_out ~ '^[a-z][a-z0-9_]{0,39}$'),
  -- Names only: resolution, priority, reporter, assignee, labels, components, versions, and the links to other tickets.
  facts jsonb not null default '{}'::jsonb check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 2097152),
  -- The picked own fields, by the tracker's id of the field.
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object' and octet_length(fields::text) <= 2097152),
  -- The changes of its status, resolution, type and key, newest first.
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array' and octet_length(history::text) <= 262144),
  due_on date,
  created_on timestamptz not null,
  changed_on timestamptz not null,
  resolved_on timestamptz,
  digest bytea not null check (octet_length(digest) = 16),
  state text not null default 'here' check (state in ('here', 'gone')),
  read_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, tracker_id) references tracker_projects (org_id, id) on delete cascade
);
create unique index tracker_items_external on tracker_items (org_id, tracker_id, external_id);
create index tracker_items_key on tracker_items (org_id, tracker_id, key);
create index tracker_items_parent on tracker_items (org_id, tracker_id, parent_key) where parent_key is not null;
alter table tracker_items enable row level security;
alter table tracker_items force row level security;
create policy org_isolation on tracker_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tracker_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tracker_items as permissive for select to nexgile_backup using (true);
