-- STU-3 (#1404): the assistant of Studio's projects (apps/platform-api/src/studio/assistant, docs/agents/assistant.md). A person says
-- what an agent or a workflow shall do, and the assistant proposes the files.
--
-- studio_chats: a conversation of one person about one project. Only that person reads it. A deleted chat goes a day later, and one that
-- nobody used for some months goes too (`studio.assistant.purge`): what its answers cost counts until the end of the day.
--
-- studio_chat_messages: `person` wrote it, `assistant` answered it, and a `note` says what the person did with the draft, so that the
-- assistant knows it when it answers the next time. An answer grows while `status` is `streaming`: each write counts `seq` up. `questions`:
-- the card with which the assistant asked; `answers`: what the person chose on it. `rounds`: how often the answer proposed files.
--
-- studio_drafts: what the assistant proposes and nobody took yet, one for each chat: the files that would change (`[path, content]`, with
-- null for a file that goes) over `base_version`, the version of the project that the assistant saw. Nothing of it is in the project.
-- `revision` counts each change, so that a person takes what they saw.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys
-- starting with org_id. `guest_limit` (0303, ADR 0028): a guest with a role on a project of Specs reads nothing of them. Everything goes
-- with the project, with the person's account and with the organisation. Expand only: three new tables.
create table studio_chats (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  title text not null check (length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_chats_of_person on studio_chats (org_id, project_id, user_id, updated_at desc);
-- The daily job that takes away what nobody needs any more, across organisations.
create index studio_chats_updated on studio_chats (updated_at);
alter table studio_chats enable row level security;
alter table studio_chats force row level security;
create policy org_isolation on studio_chats
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_chats as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_chats as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_chats as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_chat_messages (
  id uuid not null,
  org_id uuid not null,
  chat_id uuid not null,
  role text not null check (role in ('person', 'assistant', 'note')),
  status text not null default 'done' check (status in ('streaming', 'done', 'failed', 'canceled')),
  text text not null default '' check (length(text) <= 100000),
  seq integer not null default 0 check (seq >= 0),
  error_code text check (error_code ~ '^[a-z][a-z_]{0,59}$'),
  questions jsonb check (jsonb_typeof(questions) = 'array'),
  answers jsonb check (jsonb_typeof(answers) = 'object'),
  note jsonb check (jsonb_typeof(note) = 'object' and octet_length(note::text) <= 262144),
  rounds smallint not null default 0 check (rounds >= 0),
  workspace_id uuid references workspaces(id) on delete set null,
  model text check (length(model) <= 200),
  cost_usd numeric(10, 4) check (cost_usd >= 0),
  max_cost_usd numeric(10, 4) check (max_cost_usd >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, chat_id) references studio_chats (org_id, id) on delete cascade,
  check (status <> 'streaming' or role = 'assistant'),
  check ((role = 'note') = (note is not null)),
  check (questions is null or role = 'assistant'),
  check (answers is null or role = 'person')
);
create index studio_chat_messages_of_chat on studio_chat_messages (org_id, chat_id, created_at, id);
-- One answer at a time, whatever two requests do at once.
create unique index studio_chat_messages_streaming on studio_chat_messages (org_id, chat_id) where status = 'streaming';
-- What the answers of a day cost.
create index studio_chat_messages_finished on studio_chat_messages (org_id, finished_at) where role = 'assistant';
alter table studio_chat_messages enable row level security;
alter table studio_chat_messages force row level security;
create policy org_isolation on studio_chat_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_chat_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_chat_messages as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_chat_messages as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_drafts (
  org_id uuid not null,
  chat_id uuid not null,
  base_version integer not null check (base_version between 1 and 5000),
  revision integer not null check (revision >= 1),
  summary text not null default '' check (length(summary) <= 2000),
  -- Up to 4 MB of files; as JSON a character can take more.
  files jsonb not null check (jsonb_typeof(files) = 'array' and octet_length(files::text) <= 16777216),
  updated_at timestamptz not null default now(),
  primary key (org_id, chat_id),
  foreign key (org_id, chat_id) references studio_chats (org_id, id) on delete cascade
);
alter table studio_drafts enable row level security;
alter table studio_drafts force row level security;
create policy org_isolation on studio_drafts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_drafts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_drafts as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_drafts as restrictive for select to nexgile_app using ((select public.guest_open()));
