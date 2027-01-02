-- CMP-1 (#2433): the company map (apps/platform-api/src/company-map, docs/cloud/company-map.md): one meaning of things, links, numbers and words for a whole
-- organisation. An entry has the states and the rules of Studio's business map (0358_studio_map.sql, packages/agent-ontology).
--
-- company_maps: one row for each organisation that has opened its map. version: how often what counts became another thing, version_at: when it did last. changes: counts every write; whoever
--   writes holds this row, so what changed can be read in its order. people_for_final: how many people have to approve an action that cannot be taken back.
--
-- kind, in each of them: one of COMPANY_MAP_KINDS (packages/platform-client). The code checks it, so that a new kind needs no migration.
--
-- company_map_entries: every entry as the people see it who write and approve, also drafts, and those that somebody took out (state `removed`: the id stays
--   taken). content, digest, about, revision, counts_from, title, owner, risk, rank, alone, sources: as in studio_map_entries; about also has who wrote the text
--   since it was approved last. area: the part of the company, no part of the text. counts: an approved text is in use. words: what a search looks in.
--   names: the entries that this one names ('object/customer'). own: the sources that it needs by itself, needs: with those of the entries that it names.
--   Each of these is a list of conditions, and all have to hold: 'crm' (who sees it may ask crm), 'crm|erp' (at least one of them: a thing with parts in both).
--   needs_before: what it needed before that changed last, so that an open page of somebody who has lost it is told. changed: company_maps.changes of its last write.
--
-- company_map_texts: every text that counted, and in which versions: to_version null is now. It is what everybody else sees, and the only table that an
--   answer, a chat or an agent is given something from. state: approved, or outdated (somebody took the approval back, or its source changed). Rows of old versions stay.
--
-- company_map_versions: who made a version, when, by which decision, about how many entries. No two are made in the same millisecond: outside the map a version
--   is named by its moment, because its number would tell how often something changed that is not for everybody. company_map_decisions: who decided what about which content, and
--   when. changed: company_maps.changes of this write. needs: as of the entry at that moment, because a note can say what somebody else may not know. No row is ever changed, except that a person becomes
--   null when their account is deleted.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with
-- org_id. All of it goes with the organisation. Expand only: five new tables that the release before this one does not know.
create table company_maps (
  org_id uuid primary key references organizations (id) on delete cascade,
  version integer not null default 0 check (version >= 0),
  version_at timestamptz,
  changes bigint not null default 0 check (changes >= 0),
  people_for_final smallint not null default 2 check (people_for_final between 1 and 3),
  check ((version = 0) = (version_at is null))
);

create table company_map_entries (
  org_id uuid not null references company_maps (org_id) on delete cascade,
  kind text not null check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" not null check (char_length(entry_id) between 1 and 64),
  state text not null check (state in ('draft', 'tested', 'approved', 'outdated', 'removed')),
  revision integer not null default 1 check (revision >= 1),
  content json not null check (octet_length(content::text) <= 4194304),
  digest text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  about json not null,
  counts_from integer not null default 1 check (counts_from >= 1),
  title text not null check (char_length(title) between 1 and 400),
  owner text check (char_length(owner) <= 400),
  area text check (char_length(area) between 1 and 60),
  risk text not null check (risk in ('high', 'middle', 'low')),
  rank smallint not null check (rank >= 0),
  alone text check (alone in ('action', 'money', 'guess', 'access')),
  counts boolean not null default false,
  sources text[] not null default '{}',
  words text not null check (char_length(words) <= 8000),
  names text[] not null default '{}',
  own text[] not null default '{}',
  needs text[] not null default '{}',
  needs_before text[] not null default '{}',
  changed bigint not null check (changed >= 1),
  updated_at timestamptz not null,
  primary key (org_id, kind, entry_id)
);
create index company_map_entries_order_idx on company_map_entries (org_id, rank, title, kind, entry_id);
create index company_map_entries_changed_idx on company_map_entries (org_id, changed);

create table company_map_texts (
  org_id uuid not null references company_maps (org_id) on delete cascade,
  kind text not null check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" not null check (char_length(entry_id) between 1 and 64),
  from_version integer not null check (from_version >= 1),
  to_version integer check (to_version > from_version),
  state text not null check (state in ('approved', 'outdated')),
  revision integer not null check (revision >= 1),
  content json not null check (octet_length(content::text) <= 4194304),
  digest text not null check (digest ~ '^sha256:[0-9a-f]{64}$'),
  about json not null,
  valid_from date,
  valid_until date,
  title text not null check (char_length(title) between 1 and 400),
  owner text check (char_length(owner) <= 400),
  area text check (char_length(area) between 1 and 60),
  risk text not null check (risk in ('high', 'middle', 'low')),
  rank smallint not null check (rank >= 0),
  alone text check (alone in ('action', 'money', 'guess', 'access')),
  sources text[] not null default '{}',
  words text not null check (char_length(words) <= 8000),
  names text[] not null default '{}',
  own text[] not null default '{}',
  needs text[] not null default '{}',
  needs_before text[] not null default '{}',
  changed bigint not null check (changed >= 1),
  updated_at timestamptz not null,
  primary key (org_id, kind, entry_id, from_version)
);
create unique index company_map_texts_now_idx on company_map_texts (org_id, kind, entry_id) where to_version is null;
create index company_map_texts_order_idx on company_map_texts (org_id, rank, title, kind, entry_id) where to_version is null;
create index company_map_texts_from_idx on company_map_texts (org_id, from_version);
create index company_map_texts_until_idx on company_map_texts (org_id, to_version);
create index company_map_texts_changed_idx on company_map_texts (org_id, changed);

create table company_map_versions (
  org_id uuid not null references company_maps (org_id) on delete cascade,
  version integer not null check (version >= 1),
  decision text not null check (char_length(decision) between 1 and 40),
  made_by uuid references users (id) on delete set null,
  made_at timestamptz not null,
  entries integer not null check (entries >= 1),
  note text not null default '' check (char_length(note) <= 1000),
  primary key (org_id, version),
  unique (org_id, made_at)
);
create index company_map_versions_made_by_idx on company_map_versions (made_by) where made_by is not null;

create table company_map_decisions (
  org_id uuid not null references company_maps (org_id) on delete cascade,
  id uuid not null,
  kind text not null check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" not null check (char_length(entry_id) between 1 and 64),
  decision text not null check (decision in ('write', 'approve', 'reject', 'change', 'give', 'area', 'take', 'turn_down', 'stop', 'outdated', 'take_out', 'bring_back')),
  digest text check (digest ~ '^sha256:[0-9a-f]{64}$'),
  digest_after text check (digest_after ~ '^sha256:[0-9a-f]{64}$'),
  revision integer not null check (revision >= 1),
  person_id uuid references users (id) on delete set null,
  decided_at timestamptz not null,
  note text not null default '' check (char_length(note) <= 1000),
  version integer check (version >= 1),
  changed bigint not null check (changed >= 1),
  needs text[] not null default '{}',
  primary key (org_id, id)
);
create index company_map_decisions_entry_idx on company_map_decisions (org_id, kind, entry_id, decided_at desc, id desc);
create index company_map_decisions_approvals_idx on company_map_decisions (org_id, person_id, decided_at) where decision = 'approve';
create index company_map_decisions_person_idx on company_map_decisions (person_id) where person_id is not null;

do $$
declare
  name text;
begin
  foreach name in array array['company_maps', 'company_map_entries', 'company_map_texts', 'company_map_versions', 'company_map_decisions'] loop
    execute format('alter table %I enable row level security', name);
    execute format('alter table %I force row level security', name);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', name);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', name);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', name);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', name);
  end loop;
end $$;
