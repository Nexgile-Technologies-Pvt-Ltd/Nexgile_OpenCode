-- CMP-8 (#2440): the sources of the company map are looked at, and an entry that lost something it needs gives no answer (apps/platform-api/src/company-map/watch,
-- docs/cloud/company-map-changes.md). Behind cloud.company_map, off. Names of tables and columns and their types, as they are in data_tables already; never a row of a source.
--
-- company_map_looks: the last look at a source: over which of its ways its tables were read (way_id) and when (read_at), when any of its ways was read last (newest_at: a list that was written
--   while somebody looked is a reason for another look), a digest of all of them (contents), the name of each table
--   with the moment in which it was seen first (tables: [schema, name, milliseconds]; 0 is the first look of all), up to which write of the map its entries were looked at (changes), and when
--   the source has to be read again before its turn (next_at): a whole table is missing, and a second look decides.
--
-- company_map_watched: an entry that rests on a source (by the key that the entry names). digest: of the content that was looked at. tables: how the tables that it needs were when it was
--   right last (right_at): prints in company_map_table_prints. state: null while it is right; waiting: for a second look; asked: somebody should look, and it stays in use until `until`; stopped:
--   it gives no answer; back: the source is as it was, and somebody may say that it counts again. seen: names all changes together. changes: what changed, with what could be the new
--   name. answers: what somebody has said already while another change waits: that the entry is right all the same, or the new name. told: the changes of which somebody has a message already.
--
-- company_map_table_prints: a table as it was, once for all entries that need it: its name, its columns and their types. Gone with the last entry that names it.
--
-- studio_runtime_sources.wanted_at: somebody waits for the tables of this connection to be read again before their turn.
--
-- company_map_decisions: one more decision: an entry counts again after its source had changed.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id. All of it goes with
-- the organisation, a look with its source, and what is watched with its entry. Expand only: new tables, a column that may be null, and a list of words that got longer.
create table company_map_looks (
  org_id uuid not null,
  source_id uuid not null,
  way_id uuid not null,
  read_at timestamptz not null,
  newest_at timestamptz not null,
  contents text not null check (char_length(contents) between 1 and 100),
  tables json not null,
  changes bigint not null check (changes >= 0),
  next_at timestamptz,
  looked_at timestamptz not null,
  primary key (org_id, source_id),
  foreign key (org_id, source_id) references company_sources (org_id, id) on delete cascade
);

create table company_map_watched (
  org_id uuid not null,
  kind text not null check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" not null,
  source text not null check (char_length(source) between 1 and 300),
  digest text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  tables text[] not null default '{}',
  right_at timestamptz,
  state text check (state in ('waiting', 'asked', 'stopped', 'back')),
  seen text,
  until timestamptz,
  found_at timestamptz,
  changes json,
  answers json,
  told text,
  primary key (org_id, kind, entry_id, source),
  foreign key (org_id, kind, entry_id) references company_map_entries (org_id, kind, entry_id) on delete cascade,
  check ((state is null) = (seen is null) and (state is null) = (found_at is null) and (state is null) = (changes is null))
);
create index company_map_watched_source_idx on company_map_watched (org_id, source);

create table company_map_table_prints (
  org_id uuid not null references organizations (id) on delete cascade,
  print text not null check (char_length(print) between 1 and 100),
  contents json not null,
  primary key (org_id, print)
);

alter table studio_runtime_sources add column wanted_at timestamptz;

alter table company_map_decisions drop constraint company_map_decisions_decision_check;
alter table company_map_decisions add constraint company_map_decisions_decision_check
  check (decision in ('write', 'approve', 'reject', 'change', 'give', 'area', 'take', 'turn_down', 'stop', 'outdated', 'again', 'take_out', 'bring_back', 'back', 'want_out', 'keep')) not valid;
alter table company_map_decisions validate constraint company_map_decisions_decision_check;

do $$
declare
  name text;
begin
  foreach name in array array['company_map_looks', 'company_map_watched', 'company_map_table_prints'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
