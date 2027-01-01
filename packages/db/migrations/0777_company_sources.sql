-- CMP-3 (#2435): one list of the systems of a company that can be asked, whoever reaches them (docs/cloud/company-map-sources.md). Behind cloud.company_map, off.
--
-- company_sources: a source: what people call it, what it is, and who is responsible. into_id: somebody said that it is the same system as another one. Then
--   it is a part of that one and stands in no list, and it keeps all that it had, so that it can go back. root_id: the source that it counts for at the end;
--   itself while it is a part of none. audience: who sees it while Cowork has no way there, since somebody reaches it only from a Runtime: those who look
--   after the databases, until they open it. With a database of Cowork it is whoever may ask that one. version: goes up with each change that a person makes.
--
-- company_source_people: who sees it, where it is some people.
--
-- company_source_keys: by what name an entry of the map calls a source. A key never changes and is never given twice: of a source that was deleted it stays
--   without one, so that no entry about it leads to another system one day.
--
-- company_source_ways: how a question gets there: a database of Cowork (connection_id) or a connection of an area of a Runtime. A way belongs to one source. name:
--   what it was called when somebody looked last. None of the two is a reference, because a way whose database was deleted is said as one that is gone.
--
-- company_sources_apart: somebody said that two are not the same, so nobody is asked again. Each side is a database (c:<id>), a connection of a Runtime
--   (r:<runtime>:<area>:<name>), in the order of the texts.
--
-- company_source_secrets: the secret under which the addresses of databases are compared, encrypted with the organisation's key. Each Runtime gets it from us,
--   and says with it what it reaches without saying an address.
--
-- studio_runtime_source_areas, studio_runtime_sources, studio_runtime_source_tables: what a Runtime tells of the databases of the areas whose administrators
--   let it: how they are called there, whether they answer, and the names of their tables and columns. No address, no account, no row. marks_*: the digests of
--   system, machine and database; is_only_here: the name of the machine means something in its own network alone. contents_at: when the tables were read there.
--   contents_digest: of these tables, so that the same ones are not sent again. receiving: pages of tables that come now, and count when the last one is there.
--
-- data_tables.primary_key, refs: the keys of a table and where they lead, as the database has them written down. Null: nobody has read them yet, or it does
--   not say them. Names of columns and tables, no value.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with
-- org_id. All goes with the organisation, and what a Runtime told goes with the Runtime. Expand only: new tables, and columns that may be null.
create table company_sources (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  about text not null default '' check (char_length(about) <= 500),
  system text not null check (system ~ '^[a-z][a-z0-9_-]{0,39}$'),
  owner_id uuid references users (id) on delete set null,
  audience text not null default 'managers' check (audience in ('managers', 'everyone', 'people')),
  into_id uuid,
  root_id uuid not null,
  version integer not null default 1 check (version > 0),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  check ((into_id is null) = (root_id = id)),
  foreign key (org_id, into_id) references company_sources (org_id, id) on delete cascade,
  foreign key (org_id, root_id) references company_sources (org_id, id) on delete cascade
);
create unique index company_sources_name_idx on company_sources (org_id, lower(name)) where into_id is null;
create index company_sources_root_idx on company_sources (org_id, root_id);
create index company_sources_into_idx on company_sources (org_id, into_id) where into_id is not null;
create index company_sources_owner_idx on company_sources (owner_id) where owner_id is not null;
create index company_sources_created_by_idx on company_sources (created_by) where created_by is not null;

create table company_source_people (
  org_id uuid not null,
  source_id uuid not null,
  user_id uuid not null,
  primary key (org_id, source_id, user_id),
  foreign key (org_id, source_id) references company_sources (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index company_source_people_user_idx on company_source_people (org_id, user_id);

create table company_source_keys (
  org_id uuid not null references organizations (id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  source_id uuid,
  primary key (org_id, key),
  foreign key (org_id, source_id) references company_sources (org_id, id) on delete set null (source_id)
);
create unique index company_source_keys_source_idx on company_source_keys (org_id, source_id) where source_id is not null;

create table company_source_ways (
  org_id uuid not null,
  id uuid not null,
  source_id uuid not null,
  kind text not null check (kind in ('cowork', 'runtime')),
  connection_id uuid,
  runtime_id uuid,
  area text check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  connection text check (char_length(connection) between 1 and 200),
  name text not null check (char_length(name) between 1 and 200),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, id),
  check (case kind when 'cowork' then connection_id is not null and num_nonnulls(runtime_id, area, connection) = 0 else connection_id is null and num_nonnulls(runtime_id, area, connection) = 3 end),
  foreign key (org_id, source_id) references company_sources (org_id, id) on delete cascade
);
create unique index company_source_ways_cowork_idx on company_source_ways (org_id, connection_id) where connection_id is not null;
create unique index company_source_ways_runtime_idx on company_source_ways (org_id, runtime_id, area, connection) where runtime_id is not null;
create index company_source_ways_source_idx on company_source_ways (org_id, source_id);
create index company_source_ways_created_by_idx on company_source_ways (created_by) where created_by is not null;

create table company_sources_apart (
  org_id uuid not null references organizations (id) on delete cascade,
  one text not null check (char_length(one) between 3 and 400),
  other text not null check (char_length(other) between 3 and 400),
  said_by uuid references users (id) on delete set null,
  said_at timestamptz not null,
  primary key (org_id, one, other),
  check (one < other)
);
create index company_sources_apart_said_by_idx on company_sources_apart (said_by) where said_by is not null;

create table company_source_secrets (
  org_id uuid primary key references organizations (id) on delete cascade,
  secret_encrypted bytea not null check (octet_length(secret_encrypted) between 1 and 4096),
  created_at timestamptz not null
);

create table studio_runtime_source_areas (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  told_at timestamptz not null,
  primary key (org_id, runtime_id, area),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);

create table studio_runtime_sources (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null,
  name text not null check (char_length(name) between 1 and 200),
  system text not null check (system ~ '^[a-z][a-z0-9_-]{0,39}$'),
  state text not null check (state in ('ready', 'failing', 'checking')),
  marks_exact text[] not null default '{}' check (cardinality(marks_exact) <= 20),
  marks_short text[] not null default '{}' check (cardinality(marks_short) <= 20),
  is_only_here boolean not null default false,
  state_at timestamptz not null,
  contents_at timestamptz,
  contents_digest text check (char_length(contents_digest) between 1 and 100),
  contents_cut boolean not null default false,
  receiving text check (char_length(receiving) between 1 and 100),
  primary key (org_id, runtime_id, area, name),
  foreign key (org_id, runtime_id, area) references studio_runtime_source_areas (org_id, runtime_id, area) on delete cascade
);

create table studio_runtime_source_tables (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null,
  connection text not null,
  contents text not null check (char_length(contents) between 1 and 100),
  schema_name text not null check (char_length(schema_name) between 1 and 300),
  name text not null check (char_length(name) between 1 and 300),
  kind text not null check (kind in ('table', 'view')),
  about text check (char_length(about) <= 2000),
  row_count double precision check (row_count >= 0),
  columns jsonb not null check (jsonb_typeof(columns) = 'array'),
  primary_key jsonb check (jsonb_typeof(primary_key) = 'array'),
  refs jsonb check (jsonb_typeof(refs) = 'array'),
  primary key (org_id, runtime_id, area, connection, contents, schema_name, name),
  foreign key (org_id, runtime_id, area, connection) references studio_runtime_sources (org_id, runtime_id, area, name) on delete cascade
);

alter table data_tables add column primary_key jsonb check (jsonb_typeof(primary_key) = 'array'), add column refs jsonb check (jsonb_typeof(refs) = 'array');

do $$
declare
  t text;
begin
  foreach t in array array['company_sources', 'company_source_people', 'company_source_keys', 'company_source_ways', 'company_sources_apart', 'company_source_secrets', 'studio_runtime_source_areas', 'studio_runtime_sources', 'studio_runtime_source_tables'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
