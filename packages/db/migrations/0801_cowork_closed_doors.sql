-- The epic DOR (#2295): an administrator closes a way in for threads that start outside the app, for the whole organisation
-- (docs/cloud/threads-from-outside.md). A row: this door is closed. Without one it is open, as every door was until now.
--
-- Only the doors that have no page of their own: the API, other AI tools, and the terminal program. Chat programs are paused on their page, and
-- tickets and comments have a switch for each project and repository.
create table cowork_closed_doors (
  org_id uuid not null references organizations(id) on delete cascade,
  door text not null check (door in ('api', 'mcp', 'cli')),
  closed_by uuid references users(id) on delete set null,
  closed_at timestamptz not null default now(),
  primary key (org_id, door)
);
create index cowork_closed_doors_closed_by_idx on cowork_closed_doors (closed_by) where closed_by is not null;
alter table cowork_closed_doors enable row level security;
alter table cowork_closed_doors force row level security;
create policy org_isolation on cowork_closed_doors
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on cowork_closed_doors as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on cowork_closed_doors as permissive for select to nexgile_backup using (true);
