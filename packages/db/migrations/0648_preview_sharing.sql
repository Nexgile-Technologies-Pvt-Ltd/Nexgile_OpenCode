-- SHW-2 (#2340): sharing an app with a click (apps/platform-api/src/modules/previews, docs/cloud/previews.md).
--
-- previews.audience: two more values. people: those whom preview_people names, beside the people of the workspace. public: whoever has the address and its
-- password, without an account; password_hash is there for these alone. in_pull_request: the address stands in the text of the thread's pull request.
-- link_due: the workspace's runner is still to be told of that, because it was not there.
-- branch: what was shown when it was shared. guest_visits: how often the password let somebody in. revision counts the changes. end_reason: also rules, when the organisation's rules
-- do not allow it any more.
--
-- preview_guest_passes: like preview_passes, for somebody who came with the password: nobody knows who it is, so there is no person and no session.
--
-- preview_rules: how far the owner and the editors of a workspace may share, and for how many days. Without a row the usual ones hold (PREVIEW_RULES in
-- packages/platform-client/src/schemas/previews.ts).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: two more values of a check, one more of another, columns that are null or have a default, three new tables.
alter table previews drop constraint previews_audience_check;
alter table previews add constraint previews_audience_check check (audience in ('workspace', 'people', 'org', 'public')) not valid;
alter table previews validate constraint previews_audience_check;
alter table previews drop constraint previews_end_reason_check;
alter table previews add constraint previews_end_reason_check check (end_reason in ('person', 'expired', 'chat_deleted', 'workspace_deleted', 'creator_left', 'rules')) not valid;
alter table previews validate constraint previews_end_reason_check;
alter table previews add column password_hash text;
alter table previews add column in_pull_request boolean not null default false;
alter table previews add column link_due boolean not null default false;
alter table previews add column branch text;
alter table previews add column guest_visits integer not null default 0;
alter table previews add column revision integer not null default 1;
alter table previews add constraint previews_password_check check ((audience = 'public') = (password_hash is not null) and char_length(password_hash) <= 300) not valid;
alter table previews validate constraint previews_password_check;
alter table previews add constraint previews_branch_check check (char_length(branch) between 1 and 300) not valid;
alter table previews validate constraint previews_branch_check;

create table preview_people (
  org_id uuid not null,
  preview_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null,
  primary key (org_id, preview_id, user_id),
  foreign key (org_id, preview_id) references previews (org_id, id) on delete cascade
);
create index preview_people_person on preview_people (user_id);
alter table preview_people enable row level security;
alter table preview_people force row level security;
create policy org_isolation on preview_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on preview_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on preview_people as permissive for select to nexgile_backup using (true);
create policy guest_limit on preview_people as restrictive for select to nexgile_app using ((select public.guest_open()));

create table preview_guest_passes (
  org_id uuid not null,
  preview_id uuid not null,
  hash bytea not null check (octet_length(hash) = 32),
  kind text not null check (kind in ('code', 'pass')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  primary key (org_id, preview_id, hash),
  foreign key (org_id, preview_id) references previews (org_id, id) on delete cascade
);
create unique index preview_guest_passes_hash on preview_guest_passes (hash);
create index preview_guest_passes_expires on preview_guest_passes (expires_at);
alter table preview_guest_passes enable row level security;
alter table preview_guest_passes force row level security;
create policy org_isolation on preview_guest_passes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on preview_guest_passes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on preview_guest_passes as permissive for select to nexgile_backup using (true);
create policy guest_limit on preview_guest_passes as restrictive for select to nexgile_app using ((select public.guest_open()));

create table preview_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  owners text not null check (owners in ('nobody', 'workspace', 'people', 'org', 'public')),
  editors text not null check (editors in ('nobody', 'workspace', 'people', 'org', 'public')),
  days integer not null check (days between 1 and 7),
  revision integer not null default 1,
  updated_at timestamptz not null,
  updated_by uuid references users(id) on delete set null
);
create index preview_rules_updated_by on preview_rules (updated_by) where updated_by is not null;
alter table preview_rules enable row level security;
alter table preview_rules force row level security;
create policy org_isolation on preview_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on preview_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on preview_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on preview_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
