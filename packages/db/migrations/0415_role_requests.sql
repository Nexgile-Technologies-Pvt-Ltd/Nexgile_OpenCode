-- A viewer asks for the role Editor (apps/platform-api/src/modules/role-requests/,
-- docs/cloud/organisations-and-roles.md#asking-for-the-role-editor).
--
-- role_requests: one row for each time a member asked. A request is open until it is decided on, or until `expires_at`; a
-- member has at most one that nobody decided on. It goes with the membership.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- Expand only: a new table.
create table role_requests (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  note text check (char_length(note) between 1 and 500),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  accepted boolean,
  check ((decided_at is null) = (accepted is null)),
  unique (org_id, id),
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create unique index role_requests_open_key on role_requests (org_id, user_id) where decided_at is null;
create index role_requests_user_idx on role_requests (org_id, user_id, created_at desc);
create index role_requests_expires_idx on role_requests (expires_at);
create index role_requests_decided_by_idx on role_requests (decided_by) where decided_by is not null;

alter table role_requests enable row level security;
alter table role_requests force row level security;
create policy org_isolation on role_requests using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on role_requests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on role_requests as permissive for select to nexgile_backup using (true);
-- a guest of the organisation, and somebody with a role on a part of a project, find nothing here
create policy guest_limit on role_requests as restrictive for select to nexgile_app using ((select public.guest_open()));
