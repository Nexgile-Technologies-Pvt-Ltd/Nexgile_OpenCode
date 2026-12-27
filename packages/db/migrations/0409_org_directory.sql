-- The people and groups that a company's directory (Microsoft Entra ID, Okta and others) sends over SCIM 2.0
-- (apps/platform-api/src/modules/directory/, docs/cloud/directory.md). Until now somebody who left the company kept their membership
-- until somebody removed it here by hand.
--
-- org_directory_people: one row for each person the directory sent. `user_id` is their account here, once it is known; `active` is
-- what the directory last said, and `active_at` when it last changed to that; `last_role` is the role they had when the directory
-- switched them off, which they get back with the next switching on; `kept_out`: somebody here ended their membership while the
-- directory had them switched on, so their next sign-in does not bring it back. The name and address are the directory's own
-- words: they never change an account.
-- org_directory_groups, org_directory_members: the groups it sent, and who is in them. A group gives a role by the table that the
-- owners keep with the identity provider (org_identity_providers.group_roles).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies. No
-- guest_limit policy: no route that a guest may call reads or writes these tables.
-- Expand only: new tables.
create table org_directory_people (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  external_id text check (length(external_id) between 1 and 256),
  user_name citext not null check (length(user_name::text) between 1 and 320),
  email citext check (length(email::text) between 3 and 320),
  display_name text check (length(display_name) between 1 and 200),
  given_name text check (length(given_name) between 1 and 200),
  family_name text check (length(family_name) between 1 and 200),
  active boolean not null default true,
  active_at timestamptz not null default now(),
  user_id uuid references users(id) on delete set null,
  kept_out boolean not null default false,
  last_role text check (last_role in ('owner', 'admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, user_name)
);
create unique index org_directory_people_user_idx on org_directory_people (org_id, user_id) where user_id is not null;
create index org_directory_people_user_id_idx on org_directory_people (user_id) where user_id is not null;
create index org_directory_people_email_idx on org_directory_people (org_id, email) where email is not null;
create index org_directory_people_external_idx on org_directory_people (org_id, external_id) where external_id is not null;

create table org_directory_groups (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  external_id text check (length(external_id) between 1 and 256),
  display_name citext not null check (length(display_name::text) between 1 and 256),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, display_name)
);

create table org_directory_members (
  org_id uuid not null,
  group_id uuid not null,
  person_id uuid not null,
  primary key (org_id, group_id, person_id),
  foreign key (org_id, group_id) references org_directory_groups (org_id, id) on delete cascade,
  foreign key (org_id, person_id) references org_directory_people (org_id, id) on delete cascade
);
create index org_directory_members_person_idx on org_directory_members (org_id, person_id);

do $$
declare
  t text;
begin
  foreach t in array array['org_directory_people', 'org_directory_groups', 'org_directory_members'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;
