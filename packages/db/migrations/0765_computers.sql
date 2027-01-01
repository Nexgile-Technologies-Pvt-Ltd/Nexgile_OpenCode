-- CLI-7 (#2376): folders of people's own computers, for their chats in the cloud (apps/platform-api/src/modules/computers, docs/desktop/share-a-folder.md).
--
-- computers: one computer whose person lets their own chats of this organisation use folders on it, until `until`. device_id is made on the computer, so that the
-- same one is one row. may_write, may_run: what its person allows; the computer looks at that itself too. Which folders they are is not kept here: only the
-- computer knows it. secret_hash opens the line of the share. grant_id or token_id: the sign-in of the program that shared it; when it ends, so does this.
-- line_*: the connection that is open now, and in which copy of platform-api. ended_at: over; the row goes after 30 days.
-- computer_rules: how far people of the organisation may go. Without a row nobody shares anything (COMPUTER_REACH in packages/platform-client).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: two new tables.
create table computers (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  device_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  system text not null check (system in ('windows', 'macos', 'linux')),
  may_write boolean not null,
  may_run boolean not null,
  secret_hash bytea not null check (octet_length(secret_hash) = 32),
  grant_id uuid,
  token_id uuid,
  created_at timestamptz not null,
  shared_at timestamptz not null,
  until timestamptz not null,
  used_at timestamptz,
  line_id uuid,
  line_address text check (char_length(line_address) <= 300),
  line_at timestamptz,
  ended_at timestamptz,
  end_reason text check (end_reason in ('person', 'time', 'rules', 'left')),
  unique (org_id, id),
  check ((ended_at is null) = (end_reason is null)),
  check ((grant_id is null) <> (token_id is null))
);
create unique index computers_device on computers (org_id, user_id, device_id) where ended_at is null;
create index computers_user on computers (user_id);
create index computers_until on computers (until) where ended_at is null;
create index computers_ended on computers (ended_at) where ended_at is not null;

create table computer_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  reach text not null check (reach in ('off', 'read', 'write', 'commands')),
  revision integer not null default 1,
  updated_at timestamptz not null,
  updated_by uuid references users(id) on delete set null
);
create index computer_rules_updated_by on computer_rules (updated_by) where updated_by is not null;

alter table computers enable row level security;
alter table computers force row level security;
create policy org_isolation on computers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on computers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on computers as permissive for select to nexgile_backup using (true);
create policy guest_limit on computers as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table computer_rules enable row level security;
alter table computer_rules force row level security;
create policy org_isolation on computer_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on computer_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on computer_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on computer_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
