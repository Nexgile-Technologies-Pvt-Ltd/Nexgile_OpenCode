-- AUT-1 (#2348): what starts a task of a Cowork workspace from outside (docs/cloud/start-a-task.md). The base of AUT-2, AUT-3 and AUT-4 too.
--
-- cowork_tasks: the tasks of a workspace as its runner told them last, so that a message can be checked while the workspace sleeps. The tasks
-- themselves live in the workspace; of their instructions only the names of the fields are here that they ask for (uses). gone_at: the
-- workspace has it no more; the row goes a day later. last_number: the messages of a task are counted from 1.
--
-- cowork_task_starts: what can start a task: one row for each start. kind `address`: a message to its address, of which only the SHA-256
-- is kept and the last four letters to tell two of them apart. settings: which fields a run gets and where the id of a message stands.
-- version: goes up with each change, so that of two people who change it at the same time the second is told.
--
-- cowork_task_messages: what came in, 30 days. number: none for one that was not taken. key_hash: a SHA-256 of its id, so that the same
-- message starts one run; times, last_came_at: how often it came, and when last. content: JSON with keys hidden before it was written, while the message waits and for the last ten of a task.
-- in_name_of: who made the address, or pressed "Start again": the rights of a run are theirs. again_of: the number it was started again from.
--
-- cowork_task_queues: a workspace with messages that wait: why, when the next try is, and which instance works on it now (held_by, held_until).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: four new tables.
create table cowork_tasks (
  org_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  task_id text not null check (char_length(task_id) between 1 and 100),
  name text not null check (char_length(name) <= 300),
  project_id text check (char_length(project_id) <= 200),
  project_slug text check (char_length(project_slug) <= 100),
  project_name text check (char_length(project_name) <= 300),
  enabled boolean not null,
  runs text not null check (runs ~ '^[a-z][a-z_]{0,31}$'),
  uses jsonb not null default '[]' check (jsonb_typeof(uses) = 'array'),
  last_number integer not null default 0 check (last_number >= 0),
  last_message_at timestamptz,
  gone_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, workspace_id, task_id)
);
create index cowork_tasks_workspace on cowork_tasks (workspace_id);
create index cowork_tasks_gone on cowork_tasks (gone_at) where gone_at is not null;

create table cowork_task_starts (
  id uuid not null,
  org_id uuid not null,
  workspace_id uuid not null,
  task_id text not null,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,31}$'),
  enabled boolean not null default true,
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object'),
  secret_hash text check (secret_hash ~ '^[0-9a-f]{64}$'),
  ends text check (char_length(ends) = 4),
  signing_secret_encrypted bytea check (octet_length(signing_secret_encrypted) <= 4096),
  signing_ends text check (char_length(signing_ends) <= 4),
  signing_since timestamptz,
  version integer not null default 1 check (version >= 1),
  made_by uuid references users(id) on delete set null,
  made_at timestamptz not null,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id, workspace_id, task_id) references cowork_tasks (org_id, workspace_id, task_id) on delete cascade,
  check (kind <> 'address' or (secret_hash is not null and ends is not null)),
  check ((signing_secret_encrypted is null) = (signing_since is null))
);
create unique index cowork_task_starts_secret on cowork_task_starts (org_id, secret_hash) where secret_hash is not null;
create unique index cowork_task_starts_address on cowork_task_starts (org_id, workspace_id, task_id) where kind = 'address';
create index cowork_task_starts_task on cowork_task_starts (org_id, workspace_id, task_id);
create index cowork_task_starts_person on cowork_task_starts (made_by);

create table cowork_task_messages (
  id uuid not null,
  org_id uuid not null,
  workspace_id uuid not null,
  task_id text not null,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,31}$'),
  number integer check (number >= 1),
  key_hash text check (key_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null,
  times integer not null default 1 check (times >= 1),
  last_came_at timestamptz,
  title text check (char_length(title) <= 200),
  content text,
  bytes integer not null default 0 check (bytes >= 0),
  state text not null check (state ~ '^[a-z][a-z_]{0,31}$'),
  reason text check (reason ~ '^[a-z][a-z_]{0,63}$'),
  detail text check (char_length(detail) <= 300),
  in_name_of uuid references users(id) on delete set null,
  again_of integer check (again_of >= 1),
  project_id text check (char_length(project_id) <= 200),
  thread_id text check (char_length(thread_id) <= 200),
  session_id text check (char_length(session_id) <= 200),
  nothing_new boolean not null default false,
  spent_usd numeric(12, 6) check (spent_usd >= 0),
  -- When the runner took it, and when it told last how its run stands.
  taken_at timestamptz,
  heard_at timestamptz,
  ended_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, workspace_id, task_id) references cowork_tasks (org_id, workspace_id, task_id) on delete cascade
);
create unique index cowork_task_messages_number on cowork_task_messages (org_id, workspace_id, task_id, number) where number is not null;
create unique index cowork_task_messages_once on cowork_task_messages (org_id, workspace_id, task_id, key_hash) where key_hash is not null;
create index cowork_task_messages_list on cowork_task_messages (org_id, workspace_id, task_id, received_at desc, id desc);
create index cowork_task_messages_waiting on cowork_task_messages (org_id, workspace_id, received_at, id) where state = 'waiting';
create index cowork_task_messages_open on cowork_task_messages (org_id, workspace_id, heard_at) where taken_at is not null and ended_at is null;
create index cowork_task_messages_thread on cowork_task_messages (org_id, workspace_id, thread_id) where thread_id is not null;
create index cowork_task_messages_kept on cowork_task_messages (org_id, workspace_id, task_id, received_at desc) where content is not null;
create index cowork_task_messages_old on cowork_task_messages (received_at);
create index cowork_task_messages_person on cowork_task_messages (in_name_of);

create table cowork_task_queues (
  org_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  reason text not null check (reason ~ '^[a-z][a-z_]{0,31}$'),
  reason_since timestamptz not null,
  tries integer not null default 0 check (tries >= 0),
  next_at timestamptz,
  held_by uuid,
  held_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, workspace_id),
  check ((held_by is null) = (held_until is null))
);
create index cowork_task_queues_workspace on cowork_task_queues (workspace_id);
create index cowork_task_queues_due on cowork_task_queues (next_at);

alter table cowork_tasks enable row level security;
alter table cowork_tasks force row level security;
create policy org_isolation on cowork_tasks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_tasks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_tasks as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_tasks as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_task_starts enable row level security;
alter table cowork_task_starts force row level security;
create policy org_isolation on cowork_task_starts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_task_starts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_task_starts as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_task_starts as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_task_messages enable row level security;
alter table cowork_task_messages force row level security;
create policy org_isolation on cowork_task_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_task_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_task_messages as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_task_messages as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_task_queues enable row level security;
alter table cowork_task_queues force row level security;
create policy org_isolation on cowork_task_queues
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_task_queues as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_task_queues as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_task_queues as restrictive for select to nexgile_app using ((select public.guest_open()));
