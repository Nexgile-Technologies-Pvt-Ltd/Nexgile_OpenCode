-- MCH-1 (#2326): a machine of its own for a thread (apps/platform-api/src/modules/runners/threads/, docs/cloud/workspaces-and-runners.md,
-- "A machine for a thread"; ADR 0045).
--
-- workspaces.kind = 'thread': such a machine is a row of workspaces, so that the start, the wake, the line, the limits and the time are those of every
-- workspace. thread_of is the workspace that it belongs to. No page and no route shows it as a workspace, and it has no list of people: whoever may
-- open the workspace may open the machines of its threads.
--
-- thread_machines: what a thread's machine has besides. thread_id is the runner's name of the thread, never its title. over_at: the thread is over;
-- delete_at: when the machine and its disk go; kept_at: somebody asked to keep them longer. problem: why the machine cannot start, a code. gone_at:
-- nothing of it is left at the provider; the row stays for the numbers of the usage page. parent_id is workspaces.thread_of, for the unique index: a
-- thread has one machine at a time.
--
-- workspace_copies: the copies of a workspace's disk that the disks of its threads' machines are made from. A row is there before the provider is asked
-- for anything, and copy_ref names what may exist there, so a crash leaves nothing that no row names. worker and lease_until: who takes it now.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: one more value of workspaces.kind, a column that may be null, two new tables.
alter table workspaces add column thread_of uuid;
alter table workspaces add constraint workspaces_thread_of_fkey foreign key (thread_of) references workspaces(id) on delete cascade not valid;
alter table workspaces validate constraint workspaces_thread_of_fkey;
alter table workspaces drop constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_kind_check check (kind in ('interactive', 'specs_agent', 'studio_agent', 'review_agent', 'environment_build', 'thread')) not valid;
alter table workspaces validate constraint workspaces_kind_check;
alter table workspaces add constraint workspaces_thread_check check ((kind = 'thread') = (thread_of is not null)) not valid;
alter table workspaces validate constraint workspaces_thread_check;

create table workspace_copies (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  workspace_id uuid not null references workspaces(id) on delete cascade,
  state text not null check (state in ('waiting', 'taking', 'ready', 'failed', 'deleting')),
  copy_ref text check (char_length(copy_ref) between 1 and 200),
  worker uuid,
  lease_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  -- Not before this time again, after a try that failed.
  retry_at timestamptz,
  problem text check (char_length(problem) between 1 and 64),
  -- How long the workspace stood still for it.
  held_ms integer check (held_ms >= 0),
  created_at timestamptz not null,
  -- Set right before the workspace stands still for it: whoever asks for a disk after that gets another copy.
  cut_at timestamptz,
  ready_at timestamptz,
  check ((state = 'taking') = (worker is not null and lease_until is not null)),
  check (state <> 'ready' or (copy_ref is not null and cut_at is not null and ready_at is not null))
);
create index workspace_copies_workspace_idx on workspace_copies (org_id, workspace_id);
create index workspace_copies_source_idx on workspace_copies (workspace_id);
alter table workspace_copies enable row level security;
alter table workspace_copies force row level security;
create policy org_isolation on workspace_copies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on workspace_copies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on workspace_copies as permissive for select to nexgile_backup using (true);
create policy guest_limit on workspace_copies as restrictive for select to nexgile_app using ((select public.guest_open()));

create table thread_machines (
  workspace_id uuid primary key references workspaces(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  parent_id uuid not null references workspaces(id) on delete cascade,
  thread_id text not null check (char_length(thread_id) between 1 and 128),
  started_by uuid references users(id) on delete set null,
  copy_id uuid references workspace_copies(id) on delete set null,
  problem text check (char_length(problem) between 1 and 64),
  created_at timestamptz not null,
  -- When there was a free machine for it, when its disk was there, and when its runner was ready, each for the first time.
  began_at timestamptz,
  disk_at timestamptz,
  ready_at timestamptz,
  over_at timestamptz,
  delete_at timestamptz,
  kept_at timestamptz,
  kept_by uuid references users(id) on delete set null,
  gone_at timestamptz,
  check ((over_at is null) = (delete_at is null)),
  check (kept_by is null or kept_at is not null)
);
create unique index thread_machines_once on thread_machines (org_id, parent_id, thread_id) where gone_at is null;
create index thread_machines_parent_idx on thread_machines (parent_id);
create index thread_machines_due_idx on thread_machines (delete_at) where gone_at is null;
create index thread_machines_copy_idx on thread_machines (copy_id) where copy_id is not null;
create index thread_machines_started_by_idx on thread_machines (started_by) where started_by is not null;
create index thread_machines_kept_by_idx on thread_machines (kept_by) where kept_by is not null;
create index thread_machines_gone_idx on thread_machines (gone_at) where gone_at is not null;
alter table thread_machines enable row level security;
alter table thread_machines force row level security;
create policy org_isolation on thread_machines
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on thread_machines as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on thread_machines as permissive for select to nexgile_backup using (true);
create policy guest_limit on thread_machines as restrictive for select to nexgile_app using ((select public.guest_open()));
