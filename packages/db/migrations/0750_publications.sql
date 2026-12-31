-- SHW-3 (#2341): creations with an address that others open (apps/platform-api/src/modules/publications, docs/cloud/published-creations.md).
--
-- publications: one published page. workspace_id is null when the workspace was deleted: the page stays. creation_id, title, type: the creation in the
-- workspace, as it was called when it was published last. address_hash finds the page by the name in its address, which is all that opens a page for the
-- audience link; address_encrypted shows the address again to who may manage it (keys/sealed-columns.ts). audience: whom it names (publication_people),
-- the organisation, or whoever has the address. version: the one that is out. rows_rev counts the changes of what is kept with it, rows_bytes its size.
-- revision counts the changes of the page itself. ended_at: the address opens nothing any more; its files and rows are gone, and this row goes after 30 days.
--
-- publication_versions: the copy of each version that is kept. n: the creation's version. declares: the capabilities that the page asks for. needs: what it
-- does in a workspace and can not do here.
-- publication_people: whom the audience people names. publication_visitors: who of them opened it. publication_rows: what is kept with it. is_visitors: a visitor
-- wrote, changed or deleted it (data is null then), so the next version leaves it alone; the others are what the creation held when it was published. user_id
-- null: a visitor without an account, or nobody who came here.
-- publication_rules: how far people of the organisation may publish. Without a row the usual rules hold (PUBLICATION_RULES in packages/platform-client).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: six new tables.
create table publications (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid primary key,
  workspace_id uuid references workspaces(id) on delete set null,
  creation_id text not null check (char_length(creation_id) between 1 and 100),
  title text not null check (char_length(title) between 1 and 200),
  type text not null check (char_length(type) between 1 and 40),
  address_hash bytea not null check (octet_length(address_hash) = 32),
  address_encrypted bytea not null,
  audience text not null check (audience in ('people', 'org', 'link')),
  visitors_write boolean not null default false,
  asks_model boolean not null default false,
  version integer not null check (version > 0),
  rows_rev bigint not null default 0,
  rows_bytes integer not null default 0 check (rows_bytes >= 0),
  link_visits integer not null default 0,
  link_visited_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  published_at timestamptz not null,
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('person', 'expired')),
  revision integer not null default 1,
  unique (org_id, id),
  check ((ended_at is null) = (end_reason is null))
);
create unique index publications_address on publications (address_hash);
create unique index publications_creation on publications (workspace_id, creation_id) where ended_at is null;
create index publications_org on publications (org_id, id) where ended_at is null;
create index publications_workspace on publications (workspace_id) where workspace_id is not null;
create index publications_created_by on publications (created_by) where created_by is not null;
create index publications_expires on publications (expires_at) where ended_at is null;
create index publications_ended on publications (ended_at) where ended_at is not null;

create table publication_versions (
  org_id uuid not null,
  publication_id uuid not null,
  n integer not null check (n > 0),
  object_id uuid not null references objects(id) on delete cascade,
  size_bytes integer not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  declares text[] not null default '{}',
  needs text[] not null default '{}',
  published_by uuid references users(id) on delete set null,
  published_at timestamptz not null,
  primary key (org_id, publication_id, n),
  foreign key (org_id, publication_id) references publications (org_id, id) on delete cascade
);
create index publication_versions_object on publication_versions (object_id);
create index publication_versions_by on publication_versions (published_by) where published_by is not null;

create table publication_people (
  org_id uuid not null,
  publication_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null,
  primary key (org_id, publication_id, user_id),
  foreign key (org_id, publication_id) references publications (org_id, id) on delete cascade
);
create index publication_people_person on publication_people (user_id);

create table publication_visitors (
  org_id uuid not null,
  publication_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  first_at timestamptz not null,
  last_at timestamptz not null,
  visits integer not null default 1,
  primary key (org_id, publication_id, user_id),
  foreign key (org_id, publication_id) references publications (org_id, id) on delete cascade
);
create index publication_visitors_person on publication_visitors (user_id);

create table publication_rows (
  org_id uuid not null,
  publication_id uuid not null,
  collection text not null check (char_length(collection) between 1 and 64),
  id text not null check (char_length(id) between 1 and 64),
  n bigint not null,
  data jsonb,
  bytes integer not null check (bytes >= 0),
  is_visitors boolean not null,
  updated_at timestamptz not null,
  written_by text not null check (written_by in ('agent', 'user')),
  user_id uuid references users(id) on delete set null,
  primary key (org_id, publication_id, collection, id),
  check (data is not null or is_visitors),
  foreign key (org_id, publication_id) references publications (org_id, id) on delete cascade
);
create index publication_rows_person on publication_rows (user_id) where user_id is not null;

create table publication_rules (
  org_id uuid primary key references organizations(id) on delete cascade,
  reach text not null check (reach in ('nobody', 'people', 'org', 'link')),
  days integer not null check (days between 1 and 365),
  asks_model boolean not null,
  revision integer not null default 1,
  updated_at timestamptz not null,
  updated_by uuid references users(id) on delete set null
);
create index publication_rules_updated_by on publication_rules (updated_by) where updated_by is not null;

alter table publications enable row level security;
alter table publications force row level security;
create policy org_isolation on publications
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publications as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publications as permissive for select to nexgile_backup using (true);
create policy guest_limit on publications as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table publication_versions enable row level security;
alter table publication_versions force row level security;
create policy org_isolation on publication_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publication_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publication_versions as permissive for select to nexgile_backup using (true);
create policy guest_limit on publication_versions as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table publication_people enable row level security;
alter table publication_people force row level security;
create policy org_isolation on publication_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publication_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publication_people as permissive for select to nexgile_backup using (true);
create policy guest_limit on publication_people as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table publication_visitors enable row level security;
alter table publication_visitors force row level security;
create policy org_isolation on publication_visitors
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publication_visitors as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publication_visitors as permissive for select to nexgile_backup using (true);
create policy guest_limit on publication_visitors as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table publication_rows enable row level security;
alter table publication_rows force row level security;
create policy org_isolation on publication_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publication_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publication_rows as permissive for select to nexgile_backup using (true);
create policy guest_limit on publication_rows as restrictive for select to nexgile_app using ((select public.guest_open()));
alter table publication_rules enable row level security;
alter table publication_rules force row level security;
create policy org_isolation on publication_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on publication_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on publication_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on publication_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
