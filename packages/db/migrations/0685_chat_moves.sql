-- CLI-5 (#2374): chats that move from a person's computer into a workspace (apps/platform-api/src/modules/chat-moves,
-- docs/cloud/move-a-chat.md). CLI-6 (#2375) brings them back on the same table (`way`).
--
-- One row is one move. Its id comes from whoever sends, so that the same move asked twice is one. arrived: the numbers of the parts that are stored.
-- upload_object_id, upload_id: the file while its parts arrive; object_id: the file once it is whole, until the chat is there. handed_at: when the runner was asked to
-- make the chat: from then on nobody can stop it any more. tries: how often `finish` was asked for it. What the chat is called, its
-- branch and its folders are not written down here. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table chat_moves (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  created_by uuid not null references users(id) on delete cascade,
  way text not null check (way in ('to_cloud', 'to_computer')),
  state text not null check (state in ('uploading', 'taking', 'taken', 'failed', 'dropped', 'expired')),
  size_bytes bigint not null check (size_bytes > 0),
  arrived smallint[] not null default '{}',
  upload_object_id uuid,
  upload_id text check (length(upload_id) <= 1024),
  object_id uuid references objects(id) on delete set null,
  tries smallint not null default 0,
  handed_at timestamptz,
  failure text check (failure in ('no_room', 'outdated', 'damaged', 'workspace', 'failed')),
  chat_id text check (length(chat_id) between 1 and 200),
  branch_renamed boolean not null default false,
  differs integer not null default 0 check (differs >= 0),
  created_at timestamptz not null,
  finished_at timestamptz,
  primary key (org_id, id),
  check ((state = 'taken') = (chat_id is not null)),
  check ((state = 'failed') = (failure is not null)),
  check (upload_id is null or upload_object_id is not null)
);
create index chat_moves_workspace on chat_moves (workspace_id);
create index chat_moves_person on chat_moves (created_by, created_at);
create index chat_moves_object on chat_moves (object_id) where object_id is not null;
create index chat_moves_created on chat_moves (created_at);
alter table chat_moves enable row level security;
alter table chat_moves force row level security;
create policy org_isolation on chat_moves
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on chat_moves as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on chat_moves as permissive for select to nexgile_backup using (true);
create policy guest_limit on chat_moves as restrictive for select to nexgile_app using ((select public.guest_open()));
