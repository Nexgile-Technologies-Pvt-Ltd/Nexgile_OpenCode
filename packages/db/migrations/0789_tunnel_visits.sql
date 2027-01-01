-- CLI-4 and CTL-8 (#2373, #2388): who was in a workspace from their own computer (apps/platform-api/src/modules/tunnels, docs/cloud/ssh.md).
--
-- tunnel_visits: when a person last had a line of SSH, or of one of its ports, into a workspace; written when the line opens, and once an hour while it is open.
-- What a runner asks for in the name of a person (their own secrets, their Git sign-in and signature, their projects) is answered only for somebody who was there in
-- the last 24 hours (`worksHere` in apps/platform-api/src/cowork/access.ts). Who came with the browser is in gateway_connections, which belongs to the web session
-- or the sign-in of the desktop app. A service token is nobody, so it has no row.
--
-- A row goes two days after the last line, with the workspace, and with the person's membership.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, a key starting with
-- org_id. Expand only: one new table.
create table tunnel_visits (
  org_id uuid not null references organizations (id) on delete cascade,
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  last_at timestamptz not null,
  primary key (org_id, workspace_id, user_id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index tunnel_visits_workspace on tunnel_visits (workspace_id);
create index tunnel_visits_person on tunnel_visits (org_id, user_id);
create index tunnel_visits_last_at on tunnel_visits (last_at);

alter table tunnel_visits enable row level security;
alter table tunnel_visits force row level security;
create policy org_isolation on tunnel_visits
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on tunnel_visits as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on tunnel_visits as permissive for select to nexgile_backup using (true);
create policy guest_limit on tunnel_visits as restrictive for select to nexgile_app using ((select public.guest_open()));
