-- CLI-8 (#2377): what the chats and threads of each workspace are now, for the list of all work (apps/platform-api/src/cowork/all-work,
-- docs/cloud/all-work.md). Only the runner of the workspace writes it.
--
-- work_lists: one row for a workspace. list: the number that its runner gave the list when it began it; n: the last call that was taken;
-- is_complete: the whole list was told once.
-- work_entries: one chat or thread. entry: `AllWorkEntry` of packages/platform-client, with the title and the last words of the chat, secrets masked;
-- words: the same words in small letters, for the search. is_in_turn: it is as it is only while the workspace runs. told_at: when this row
-- last became another one, which is what a reader asks for. gone_at: the chat is no more; the row is then empty, and deleted after an hour.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit
-- policies. Expand only: two new tables.
create table work_lists (
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  runner_instance_id uuid not null,
  list uuid not null,
  n bigint not null check (n > 0),
  is_complete boolean not null default false,
  told_at timestamptz not null
);
create index work_lists_org on work_lists (org_id);
create table work_entries (
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  kind text not null check (kind in ('chat', 'thread')),
  id text not null check (length(id) between 1 and 200),
  list uuid not null,
  entry jsonb,
  words text not null check (length(words) <= 5000),
  is_waiting boolean not null,
  is_running boolean not null,
  is_in_turn boolean not null,
  changed_at timestamptz not null,
  told_at timestamptz not null,
  gone_at timestamptz,
  primary key (workspace_id, kind, id),
  check ((entry is null) = (gone_at is not null))
);
create index work_entries_told on work_entries (org_id, workspace_id, told_at);
create index work_entries_waiting on work_entries (org_id, workspace_id) where is_waiting;
create index work_entries_changed on work_entries (changed_at) where entry is not null;
alter table work_lists enable row level security;
alter table work_lists force row level security;
alter table work_entries enable row level security;
alter table work_entries force row level security;
create policy org_isolation on work_lists
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy org_isolation on work_entries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on work_lists as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy platform_roles on work_entries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on work_lists as permissive for select to nexgile_backup using (true);
create policy backup_read on work_entries as permissive for select to nexgile_backup using (true);
create policy guest_limit on work_lists as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy guest_limit on work_entries as restrictive for select to nexgile_app using ((select public.guest_open()));
