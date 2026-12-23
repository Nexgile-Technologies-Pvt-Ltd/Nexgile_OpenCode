-- DBR-2 (#1009): configuration tables of a customer's database as evidence for rules
-- (apps/platform-api/src/specs/config-tables, docs/specs/config-tables.md).
--
-- config_tables: a table that a person exported and imported, by its name and the system it is from. key_columns: the
--   columns that together tell its rows apart. version counts its imports. removed_at: somebody took it off the project;
--   its rows are deleted then, and the sources that name one keep what they rest on.
--
-- config_table_versions: one import: the day of the export (taken_on), the columns that were stored and the names of those
--   that were not (left_out), kept: columns with personal data that a person kept, and why (keep_reason). changes: the
--   first rows that are different from the import before, with their values; null of the first import, and of old ones.
--
-- config_table_rows: the rows of the newest import only, in the order of the file, by the sum of their key's values.
--
-- requirement_source_config_rows: one row for each source of the kind `config_row`: the row by the values of its key, the
--   column, and the value it rests on with the day of its export and the import. state: `same`; `changed` the cell has
--   another value now (now_value, now_taken_on, now_version); `gone` there is no such row or column. changed_at, told_at:
--   as in requirement_source_files.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: four new tables and one more value of a check.
create table config_tables (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  system text check (char_length(system) between 1 and 100),
  key_columns text[] not null check (cardinality(key_columns) between 1 and 5),
  version integer not null check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  removed_at timestamptz,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index config_tables_name_idx on config_tables (org_id, project_id, lower(name), lower(coalesce(system, '')));
alter table config_tables enable row level security;
alter table config_tables force row level security;
create policy org_isolation on config_tables
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on config_tables as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on config_tables as permissive for select to nexgile_backup using (true);

create table config_table_versions (
  table_id uuid not null,
  version integer not null check (version >= 1),
  org_id uuid not null,
  taken_on date not null,
  columns text[] not null check (cardinality(columns) between 1 and 100),
  left_out text[] not null default '{}' check (cardinality(left_out) <= 100),
  kept text[] not null default '{}' check (cardinality(kept) <= 100),
  keep_reason text check (char_length(keep_reason) between 1 and 1000),
  row_count integer not null check (row_count between 0 and 5000),
  added integer check (added >= 0),
  changed integer check (changed >= 0),
  gone integer check (gone >= 0),
  changes jsonb check (jsonb_typeof(changes) = 'array'),
  imported_by uuid references users (id) on delete set null,
  imported_at timestamptz not null,
  primary key (table_id, version),
  foreign key (org_id, table_id) references config_tables (org_id, id) on delete cascade
);
create index config_table_versions_table_idx on config_table_versions (org_id, table_id);
create index config_table_versions_imported_by_idx on config_table_versions (imported_by) where imported_by is not null;
alter table config_table_versions enable row level security;
alter table config_table_versions force row level security;
create policy org_isolation on config_table_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on config_table_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on config_table_versions as permissive for select to nexgile_backup using (true);

create table config_table_rows (
  table_id uuid not null,
  row_key text not null check (row_key ~ '^[0-9a-f]{64}$'),
  org_id uuid not null,
  position integer not null check (position between 1 and 5000),
  cells jsonb not null check (jsonb_typeof(cells) = 'array'),
  primary key (table_id, row_key),
  foreign key (org_id, table_id) references config_tables (org_id, id) on delete cascade
);
create index config_table_rows_position_idx on config_table_rows (org_id, table_id, position);
alter table config_table_rows enable row level security;
alter table config_table_rows force row level security;
create policy org_isolation on config_table_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on config_table_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on config_table_rows as permissive for select to nexgile_backup using (true);

create table requirement_source_config_rows (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  table_id uuid not null,
  key jsonb not null check (jsonb_typeof(key) = 'array'),
  column_name text not null check (char_length(column_name) between 1 and 200),
  value text not null check (char_length(value) <= 2000),
  taken_on date not null,
  version integer not null check (version >= 1),
  state text not null default 'same' check (state in ('same', 'changed', 'gone')),
  now_value text check (char_length(now_value) <= 2000),
  now_taken_on date,
  now_version integer check (now_version >= 1),
  changed_at timestamptz,
  told_at timestamptz,
  check ((state = 'same') = (changed_at is null)),
  check ((state = 'changed') = (now_value is not null) and (now_value is null) = (now_taken_on is null) and (now_value is null) = (now_version is null)),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, table_id) references config_tables (org_id, id) on delete cascade
);
create index requirement_source_config_rows_source_idx on requirement_source_config_rows (org_id, source_id);
create index requirement_source_config_rows_table_idx on requirement_source_config_rows (org_id, table_id);
create index requirement_source_config_rows_project_idx on requirement_source_config_rows (org_id, project_id);
create index requirement_source_config_rows_open_idx on requirement_source_config_rows (org_id, project_id, changed_at desc) where state <> 'same';
alter table requirement_source_config_rows enable row level security;
alter table requirement_source_config_rows force row level security;
create policy org_isolation on requirement_source_config_rows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_config_rows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_config_rows as permissive for select to nexgile_backup using (true);

alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change', 'ticket', 'config_row')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;

-- What two sources of the same cell have in common is kept as their `quote_sha256`, also of an empty cell.
alter table requirement_sources drop constraint requirement_sources_quote_sha256_with_quote;
alter table requirement_sources add constraint requirement_sources_quote_sha256_with_quote
  check (kind in ('code', 'config_row') or (quote is null) = (quote_sha256 is null)) not valid;
alter table requirement_sources validate constraint requirement_sources_quote_sha256_with_quote;
