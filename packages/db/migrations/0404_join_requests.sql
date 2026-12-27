-- Somebody whose company is here, and lets nobody in without an invitation, asks its administrators to let them in
-- (apps/platform-api/src/modules/join-requests/, docs/cloud/organisations-and-roles.md#asking-to-be-let-in).
--
-- join_requests: one row for each time a person asked. `email` and `name` are what they were then: the organisation does not
-- read the account of somebody who is no member. `role`: what they were given when they were let in. A request is open until it
-- is decided on, or until `expires_at`; a person has at most one that nobody decided on.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies.
-- Expand only: a new table.
create table join_requests (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  email citext not null check (length(email) <= 320),
  name text check (char_length(name) <= 200),
  note text check (char_length(note) between 1 and 500),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid references users(id) on delete set null,
  accepted boolean,
  role text check (role in ('admin', 'editor', 'viewer')),
  check ((decided_at is null) = (accepted is null)),
  check ((role is not null) = (accepted is true)),
  unique (org_id, id)
);
create unique index join_requests_open_key on join_requests (org_id, user_id) where decided_at is null;
create index join_requests_user_idx on join_requests (user_id, org_id, created_at desc);
create index join_requests_expires_idx on join_requests (expires_at);
create index join_requests_decided_by_idx on join_requests (decided_by) where decided_by is not null;

alter table join_requests enable row level security;
alter table join_requests force row level security;
create policy org_isolation on join_requests using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on join_requests as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on join_requests as permissive for select to nexgile_backup using (true);
-- a guest of the organisation, and somebody with a role on a part of a project, find nothing here
create policy guest_limit on join_requests as restrictive for select to nexgile_app using ((select public.guest_open()));
