-- NXT-1 (#2281): one list of what to do in all connected systems, with an approval before anything is written
-- (apps/platform-api/src/specs/outside-actions, docs/specs/outside-actions.md).
--
-- outside_action_kinds: what an organisation allows. A kind without a row is not allowed.
--
-- outside_action_accounts: a person's own account in a connected system, with which their approvals are done there. credential_encrypted:
--   their token, encrypted with the organisation's key. account_id, account_name: whose it is, as the system itself said.
--
-- outside_action_lists: what follows from a meeting, a finished run, a decision or a question. ask: what the person asked. state: `looking`
--   (an agent looks), `ready`, `failed` (problem says why). rest: what was found and cannot be done from here, in words.
--
-- outside_actions: one thing to do there. target: what is written to, as it was found. content: exactly what is sent. base: how the target
--   was when the content was made, to notice that somebody changed it. why, quote, source: what it rests on, with its place. asked_there: the
--   words it rests on are another system's, and nobody here said them. version: grows with each change of the content. approved_*: who said yes
--   to which version of the content, by its digest. attempt_at: noted before the other system is called; from then on it is never called again
--   for this approval, and looks, look_at say how often it was looked whether it is there. result: what was made there. before: what stood
--   there, for taking it back.
--
-- feedback_replies: what the team answered to a message of Feedback, for the person who wrote it. It stays with the message, also when the
--   list that it came from goes with its meeting; its id is the one of the outside action, so one action answers once.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- guest_limit policies, indexes starting with org_id. Everything goes with the project, and what rests on a file with the file. A person's
-- account goes with their membership and with the connection. Expand only: five new tables.
create table outside_action_kinds (
  org_id uuid not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('ticket_create', 'ticket_change', 'ticket_comment', 'page_change', 'feedback_answer')),
  allowed_by uuid references users (id) on delete set null,
  allowed_at timestamptz not null,
  primary key (org_id, kind)
);
create index outside_action_kinds_allowed_by_idx on outside_action_kinds (allowed_by) where allowed_by is not null;
alter table outside_action_kinds enable row level security;
alter table outside_action_kinds force row level security;
create policy org_isolation on outside_action_kinds
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on outside_action_kinds as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on outside_action_kinds as permissive for select to nexgile_backup using (true);

create table outside_action_accounts (
  org_id uuid not null,
  id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  credential_encrypted bytea not null,
  account_id text not null check (char_length(account_id) between 1 and 300),
  account_name text not null check (char_length(account_name) between 1 and 200),
  expires_at timestamptz,
  ended_at timestamptz,
  added_at timestamptz not null,
  primary key (org_id, id),
  unique (org_id, connection_id, user_id),
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index outside_action_accounts_user_idx on outside_action_accounts (org_id, user_id);
alter table outside_action_accounts enable row level security;
alter table outside_action_accounts force row level security;
create policy org_isolation on outside_action_accounts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on outside_action_accounts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on outside_action_accounts as permissive for select to nexgile_backup using (true);
create policy guest_limit on outside_action_accounts as restrictive for select to nexgile_app using ((select public.guest_open()));
-- a person's own, across their organisations, for the export of their data (outside of an organisation's transaction only)
create policy person_reads on outside_action_accounts for select
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table outside_action_lists (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  made_from text not null check (made_from in ('meeting', 'run', 'decision', 'question')),
  title text not null check (char_length(title) between 1 and 300),
  ask text check (char_length(ask) between 1 and 2000),
  file_id uuid,
  run_id uuid,
  point_id uuid,
  chat_id uuid,
  state text not null check (state in ('looking', 'ready', 'failed')),
  problem text check (char_length(problem) between 1 and 200),
  agent_job_id uuid references agent_jobs (id) on delete set null,
  rest jsonb not null default '[]' check (jsonb_typeof(rest) = 'array' and octet_length(rest::text) <= 65536),
  asked_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, run_id) references work_item_runs (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete cascade,
  foreign key (org_id, chat_id) references spec_agent_chats (org_id, id) on delete set null (chat_id)
);
create index outside_action_lists_project_idx on outside_action_lists (org_id, project_id, created_at desc);
create index outside_action_lists_file_idx on outside_action_lists (org_id, file_id) where file_id is not null;
create index outside_action_lists_run_idx on outside_action_lists (org_id, run_id) where run_id is not null;
create index outside_action_lists_point_idx on outside_action_lists (org_id, point_id) where point_id is not null;
create index outside_action_lists_chat_idx on outside_action_lists (org_id, chat_id) where chat_id is not null;
create unique index outside_action_lists_agent_job_idx on outside_action_lists (agent_job_id) where agent_job_id is not null;
create index outside_action_lists_asked_by_idx on outside_action_lists (asked_by) where asked_by is not null;
alter table outside_action_lists enable row level security;
alter table outside_action_lists force row level security;
create policy org_isolation on outside_action_lists
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on outside_action_lists as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on outside_action_lists as permissive for select to nexgile_backup using (true);
create policy area_limit on outside_action_lists as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy guest_limit on outside_action_lists as restrictive for select to nexgile_app using ((select public.guest_open()));

create table outside_actions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  list_id uuid not null,
  position integer not null check (position >= 1),
  kind text not null check (kind in ('ticket_create', 'ticket_change', 'ticket_comment', 'page_change', 'feedback_answer')),
  connection_id uuid,
  system text not null check (char_length(system) between 1 and 60),
  target jsonb not null check (jsonb_typeof(target) = 'object' and octet_length(target::text) <= 16384),
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 262144),
  base jsonb not null default '{}' check (jsonb_typeof(base) = 'object' and octet_length(base::text) <= 262144),
  short text not null check (char_length(short) between 1 and 200),
  why text not null check (char_length(why) between 1 and 600),
  quote text check (char_length(quote) between 1 and 1000),
  source jsonb not null check (jsonb_typeof(source) = 'object' and octet_length(source::text) <= 8192),
  if_nothing text check (char_length(if_nothing) between 1 and 400),
  asked_there boolean not null default false,
  state text not null check (state in ('waiting', 'left_out', 'approved', 'doing', 'done', 'failed', 'unsure', 'going_back', 'back')),
  reason text check (reason ~ '^[a-z][a-z_]{0,59}$'),
  words text check (char_length(words) between 1 and 1000),
  version integer not null default 1 check (version >= 1),
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz,
  approved_by uuid references users (id) on delete set null,
  approved_at timestamptz,
  approved_version integer,
  approved_digest bytea check (octet_length(approved_digest) = 32),
  account_name text check (char_length(account_name) between 1 and 200),
  attempt_at timestamptz,
  looks integer not null default 0 check (looks >= 0),
  look_at timestamptz,
  done_at timestamptz,
  result jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16384),
  before jsonb check (jsonb_typeof(before) = 'object' and octet_length(before::text) <= 262144),
  back_by uuid references users (id) on delete set null,
  back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- nothing is on its way without the yes of a person to exactly this content
  check (state not in ('approved', 'doing', 'done') or (approved_at is not null and approved_version = version and approved_digest is not null)),
  check (state not in ('doing', 'done', 'unsure', 'going_back', 'back') or attempt_at is not null),
  unique (org_id, id),
  unique (org_id, list_id, position),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, list_id) references outside_action_lists (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete set null (connection_id)
);
create index outside_actions_project_idx on outside_actions (org_id, project_id, state);
create index outside_actions_connection_idx on outside_actions (org_id, connection_id) where connection_id is not null;
create index outside_actions_look_idx on outside_actions (look_at) where look_at is not null;
create index outside_actions_changed_by_idx on outside_actions (changed_by) where changed_by is not null;
create index outside_actions_approved_by_idx on outside_actions (approved_by) where approved_by is not null;
create index outside_actions_back_by_idx on outside_actions (back_by) where back_by is not null;
alter table outside_actions enable row level security;
alter table outside_actions force row level security;
create policy org_isolation on outside_actions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on outside_actions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on outside_actions as permissive for select to nexgile_backup using (true);
create policy area_limit on outside_actions as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy guest_limit on outside_actions as restrictive for select to nexgile_app using ((select public.guest_open()));

create table feedback_replies (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  item_id uuid not null,
  text text not null check (char_length(text) between 1 and 20000),
  replied_by uuid references users (id) on delete set null,
  replied_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade
);
create index feedback_replies_item_idx on feedback_replies (org_id, item_id, replied_at);
create index feedback_replies_project_idx on feedback_replies (org_id, project_id);
create index feedback_replies_replied_by_idx on feedback_replies (replied_by) where replied_by is not null;
alter table feedback_replies enable row level security;
alter table feedback_replies force row level security;
create policy org_isolation on feedback_replies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_replies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_replies as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_replies as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
