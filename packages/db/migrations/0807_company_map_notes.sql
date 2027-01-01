-- CMP-6 (#2438): what became of the notes on databases and the terms of Specs in the company map (apps/platform-api/src/company-map/notes, docs/cloud/company-map-notes.md).
--
-- company_map_notes: one row for each note (data_notes) or term (spec_terms) that a program has read. The note and the term stay as they are. Nothing of them is copied here but the words that
--   say something else. Whoever switches the map off finds every note and every term as it was.
--   became: `entry`: the entry (kind, entry_id) was made of it, or says the same. `differs`: that entry is about the same word and says something else, and nobody has decided yet.
--     `chosen`: somebody decided that this one is right: its words are a draft of the entry (entry_digest), and the two are one as soon as somebody approves it. `own`: somebody decided that
--     both are right, each where it stands. `none`: it is no entry, and `reason` says why.
--   differs_by: the words of it that say something else ("12 months"). Null beside `differs`: nobody could compare the two, or the difference is not in a few words.
--   place: where it stands, as the source of its entry names it, so that the entry is found again when the note changes.
--   read_version: the version of the note, or the revision of the term, that was read. With another one it is read again. entry_digest: what the entry said when the two were compared.
--   by_model: the model that was asked, or null. decided_by, decided_at: who decided about a difference. asked_by, asked_at: who asked the writer last. version: goes up with each change.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A row goes with its note or its term. Expand only: a new table that the release before this one does not know.
create table company_map_notes (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  note_id uuid,
  term_id uuid references spec_terms (id) on delete cascade,
  became text not null check (became in ('entry', 'differs', 'chosen', 'own', 'none')),
  reason text check (reason in ('nothing', 'about_table', 'turned_down', 'not_readable')),
  kind text check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" check (char_length(entry_id) between 1 and 64),
  place text not null check (char_length(place) between 1 and 800),
  differs_by text check (char_length(differs_by) between 1 and 200),
  read_version integer not null check (read_version >= 1),
  entry_digest text check (entry_digest ~ '^sha256:[0-9a-f]{64}$'),
  by_model text check (char_length(by_model) between 1 and 200),
  read_at timestamptz not null,
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz,
  version integer not null default 1 check (version > 0),
  primary key (org_id, id),
  foreign key (org_id, note_id) references data_notes (org_id, id) on delete cascade,
  check (num_nonnulls(note_id, term_id) = 1),
  check (num_nonnulls(kind, entry_id) in (0, 2)),
  check ((became = 'none') = (reason is not null)),
  check (became = 'none' or entry_id is not null)
);
create unique index company_map_notes_note_idx on company_map_notes (org_id, note_id) where note_id is not null;
create unique index company_map_notes_term_idx on company_map_notes (term_id) where term_id is not null;
create index company_map_notes_entry_idx on company_map_notes (org_id, kind, entry_id) where entry_id is not null;
create index company_map_notes_decided_by_idx on company_map_notes (decided_by) where decided_by is not null;
create index company_map_notes_asked_by_idx on company_map_notes (asked_by) where asked_by is not null;

alter table company_map_notes enable row level security;
alter table company_map_notes force row level security;
create policy org_isolation on company_map_notes using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_notes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_notes as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_notes as restrictive for select to nexgile_app using ((select public.guest_open()));
