-- AUT-8 (#2355): a workstream of a workspace lives in a channel of a chat program (apps/platform-api/src/cowork/chat/workstreams, docs/cloud/workstreams-in-chat.md).
--
-- cowork_chat_homes: which workstream (`project_id`, a number of the workspace) lives in which channel. `owner_id`: who looks after it; null: nobody does since that person
--   left, and it says nothing until an administrator takes it over. `every`, `day` (0: Sunday), `at`, `time_zone`: when its summary comes, and `next_at` when the next one does.
--   `was_private`: the channel was closed when somebody agreed to it. `started_at`: what is older is not told there. `now`: how the workstream stands, as its workspace said last
--   (`now_at`), and `work`: how its threads and the cards on which it waits do, by their numbers. `last`: what the next summary is compared with: when that was, the value and
--   the cost until then, and the words of the last summary, when there was one.
-- cowork_chat_conversations.home_id, runner_thread: the conversation belongs to a workstream in a channel, and to this thread of it (null: to its coordinator).
-- cowork_chat_messages and cowork_chat_conversations: a conversation whose first message is not sent yet has a place that begins with `^`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, indexes starting with org_id. Everything
-- goes with the channel, the program or the workspace. Expand only: the version before neither reads nor writes any of it.
create table cowork_chat_homes (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  program_id uuid not null,
  room_id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  project_id text not null check (char_length(project_id) between 1 and 200),
  name text not null check (char_length(name) between 1 and 300),
  owner_id uuid,
  every text not null check (every in ('day', 'week')),
  day smallint not null check (day between 0 and 6),
  at text not null check (at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  next_at timestamptz not null,
  was_private boolean not null,
  started_at timestamptz not null,
  now jsonb check (jsonb_typeof(now) = 'object' and octet_length(now::text) <= 65536),
  now_at timestamptz,
  work jsonb not null default '{}'::jsonb check (jsonb_typeof(work) = 'object' and octet_length(work::text) <= 524288),
  last jsonb check (jsonb_typeof(last) = 'object' and octet_length(last::text) <= 32768),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, room_id, workspace_id, project_id),
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete cascade,
  foreign key (org_id, room_id) references cowork_chat_rooms (org_id, id) on delete cascade,
  foreign key (org_id, owner_id) references memberships (org_id, user_id) on delete set null (owner_id)
);
create index cowork_chat_homes_program_idx on cowork_chat_homes (org_id, program_id);
create index cowork_chat_homes_workspace_idx on cowork_chat_homes (workspace_id, project_id);
create index cowork_chat_homes_owner_idx on cowork_chat_homes (org_id, owner_id) where owner_id is not null;
create index cowork_chat_homes_next_idx on cowork_chat_homes (org_id, next_at);
create index cowork_chat_homes_updated_by_idx on cowork_chat_homes (updated_by) where updated_by is not null;
alter table cowork_chat_homes enable row level security;
alter table cowork_chat_homes force row level security;
create policy org_isolation on cowork_chat_homes using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_chat_homes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_chat_homes as permissive for select to nexgile_backup using (true);
create policy guest_limit on cowork_chat_homes as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table cowork_chat_conversations add column home_id uuid;
alter table cowork_chat_conversations add column runner_thread text check (char_length(runner_thread) between 1 and 200);
alter table cowork_chat_conversations add constraint cowork_chat_conversations_home_fkey foreign key (org_id, home_id) references cowork_chat_homes (org_id, id) on delete set null (home_id);
