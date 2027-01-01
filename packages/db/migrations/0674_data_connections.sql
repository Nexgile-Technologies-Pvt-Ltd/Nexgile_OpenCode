-- WIS-4 (#2366): the databases and warehouses of an organisation that a chat can ask (docs/cloud/data-connections.md). The platform asks them, and a
-- workspace gets rows only.
--
-- data_connections: one database, how it is signed in to, what of it may be seen, and what a question may take. settings: where it is; never a
--   secret. account: who signs in there. secret_encrypted: the password or key, encrypted with the organisation's key; null when the relay signs in. relay_system_id: the
--   database is in the network of the company, and their relay calls it; relay_digest: as what it was chosen, so another address there closes it.
--   place_version: goes up with each change of the place or the secret; what was found out about one place says nothing about the next one.
--   seen, hidden, trusted_views: what may be seen, which columns are left out or shown in part, and views that somebody looked at. proof: what the
--   last check found. proven_at: since when it is known that the account can only read; null: it is not, and nobody asks. check_*: a check that is
--   ordered or runs. catalogue_place: where a name of a table is looked for, and every schema there is. version: goes up with each change that a person makes.
--
-- data_connection_people: who may ask, where it is not everybody.
--
-- data_tables: what is in a database, as it was read last, with the columns; and what follows for each table from what may be seen: its
--   state, the columns that are hidden in it, and those that were hidden and are gone (lost). others: columns that the account may not read.
--   definition, uses: of a view, how it is made and of which tables. is_part_of: the tables that show the rows of this one as theirs.
--
-- data_questions: the record: who asked what, from which chat, what became of it, and what it took. seen_at: somebody waits for it; one that nobody
--   looks after any more is over. The rows of an answer are never kept. After 180 days `data.due` deletes a row.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys
-- starting with org_id. What a connection knows goes with it, and all with the organisation; the record of its questions stays until its days are over.
-- Expand only: four new tables that the release before this one does not know.
create table data_connections (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 60),
  about text not null default '' check (char_length(about) <= 500),
  system text not null check (system in ('snowflake', 'bigquery', 'databricks', 'redshift', 'postgresql', 'sqlserver')),
  way text not null check (way in ('password', 'key_pair', 'key', 'oauth', 'access_key', 'certificate')),
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  account text check (char_length(account) <= 300),
  secret_encrypted bytea check (octet_length(secret_encrypted) <= 131072),
  secret_set_at timestamptz,
  relay_system_id uuid,
  relay_digest text check (char_length(relay_digest) = 43),
  place_version integer not null default 1 check (place_version > 0),
  seen jsonb not null default '{"schemas": [], "tables": []}' check (jsonb_typeof(seen) = 'object'),
  hidden jsonb not null default '[]' check (jsonb_typeof(hidden) = 'array'),
  trusted_views jsonb not null default '[]' check (jsonb_typeof(trusted_views) = 'array'),
  max_seconds integer not null check (max_seconds between 5 and 60),
  max_rows integer not null check (max_rows between 1 and 10000),
  max_bytes bigint not null check (max_bytes > 0),
  person_day_bytes bigint not null check (person_day_bytes > 0),
  asks_without_estimate boolean not null default false,
  usd_per_terabyte numeric(12, 4) check (usd_per_terabyte >= 0),
  usd_per_hour numeric(12, 4) check (usd_per_hour >= 0),
  audience text not null default 'everyone' check (audience in ('everyone', 'people')),
  is_paused boolean not null default false,
  proof jsonb check (jsonb_typeof(proof) = 'object'),
  proven_at timestamptz,
  check_id uuid,
  check_until timestamptz,
  next_check_at timestamptz,
  catalogue_at timestamptz,
  catalogue_is_cut boolean not null default false,
  catalogue_place jsonb check (jsonb_typeof(catalogue_place) = 'object'),
  version integer not null default 1 check (version > 0),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  check ((relay_system_id is null) = (relay_digest is null)),
  check ((secret_encrypted is null) = (secret_set_at is null)),
  check (secret_encrypted is not null or relay_system_id is not null)
);
create unique index data_connections_name_idx on data_connections (org_id, lower(name));
create index data_connections_created_by_idx on data_connections (created_by) where created_by is not null;
create index data_connections_next_check_idx on data_connections (next_check_at) where next_check_at is not null;

create table data_connection_people (
  org_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  primary key (org_id, connection_id, user_id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index data_connection_people_user_idx on data_connection_people (org_id, user_id);

create table data_tables (
  org_id uuid not null,
  connection_id uuid not null,
  schema_name text not null check (char_length(schema_name) between 1 and 300),
  name text not null check (char_length(name) between 1 and 300),
  kind text not null check (kind in ('table', 'view')),
  about text check (char_length(about) <= 2000),
  row_count double precision check (row_count >= 0),
  columns jsonb not null check (jsonb_typeof(columns) = 'array'),
  others jsonb not null default '[]' check (jsonb_typeof(others) = 'array'),
  definition text check (char_length(definition) <= 20000),
  uses jsonb check (jsonb_typeof(uses) = 'object'),
  is_part_of jsonb not null default '[]' check (jsonb_typeof(is_part_of) = 'array'),
  state text not null check (state in ('seen', 'not_chosen', 'look_at_view', 'lost_rule')),
  hidden jsonb not null default '{}' check (jsonb_typeof(hidden) = 'object'),
  lost jsonb not null default '[]' check (jsonb_typeof(lost) = 'array'),
  primary key (org_id, connection_id, schema_name, name),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade
);
create index data_tables_state_idx on data_tables (org_id, connection_id, state);

create table data_questions (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  connection_id uuid not null,
  connection_name text not null check (char_length(connection_name) between 1 and 60),
  user_id uuid references users (id) on delete set null,
  workspace_id uuid references workspaces (id) on delete set null,
  session_id text check (char_length(session_id) between 1 and 200),
  title text not null check (char_length(title) between 1 and 120),
  statement text not null check (char_length(statement) between 1 and 50000),
  state text not null check (state in ('running', 'ok', 'refused', 'over_limit', 'failed', 'stopped')),
  reason text check (char_length(reason) between 1 and 60),
  message text check (char_length(message) <= 2000),
  tables jsonb not null default '[]' check (jsonb_typeof(tables) = 'array'),
  row_count integer check (row_count >= 0),
  stated_bytes bigint check (stated_bytes >= 0),
  read_bytes bigint check (read_bytes >= 0),
  usd numeric(14, 6) check (usd >= 0),
  ms integer check (ms >= 0),
  asked_at timestamptz not null,
  seen_at timestamptz not null,
  primary key (org_id, id)
);
create index data_questions_connection_idx on data_questions (org_id, connection_id, asked_at desc, id desc);
create index data_questions_workspace_idx on data_questions (org_id, workspace_id, asked_at desc, id desc) where workspace_id is not null;
create index data_questions_workspace_only_idx on data_questions (workspace_id) where workspace_id is not null;
create index data_questions_user_idx on data_questions (user_id, asked_at) where user_id is not null;
create index data_questions_running_idx on data_questions (seen_at) where state = 'running';
create index data_questions_asked_idx on data_questions (asked_at);

do $$
declare
  t text;
begin
  foreach t in array array['data_connections', 'data_connection_people', 'data_tables', 'data_questions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;
