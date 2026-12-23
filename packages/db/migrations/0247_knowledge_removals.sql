-- SRC-19 (#922): the copy of a file goes when its original must be deleted, and a list of what was removed
-- (apps/platform-api/src/knowledge/removal, docs/specs/removed-files.md).
--
-- knowledge_sources.delete_after_days: the source's rule for a file that is gone there. Null: the copy stays, marked as
--   withdrawn. 0 to 90: it is deleted that many days after the first sync that did not find it.
-- knowledge_files.source_gone_at: since when the file is gone at its source: withdrawn, or one of many that wait for an
--   answer (source_missing 'asked'). Null once it is there again. Kept by a trigger, so that every way a file comes and goes
--   counts from the same day. Files that are gone already count from this migration.
--
-- knowledge_removals: one row for each file that was removed because its original had to go. It is what the report lists,
--   and it holds no name and no word of the file.
--   file_id: the id the file had; its row is gone.
--   reason: `source` the source's rule, `legal` an Admin deleted it for legal reasons.
--   with_file_id: the file it was attached to, when it went with that one.
--   gone_at, after_days: since when it was gone at the source, and the rule that counted then.
--   versions, bytes: what was stored of it. quotes_cleared: the words of sources, open points and history entries that went.
--   state: `removing` its text and stored bytes wait for the job knowledge.removal, `removed` nothing of it is left.
--   tries, taken_until: how often a run of the job took it, and until when the last one has it for itself.
--   places_state: `waiting` nobody looked yet where its words are quoted, `known` knowledge_removal_places has them,
--     `partly` it has the first of very many, `unknown` the look failed and the text is gone.
--
-- knowledge_removal_places: where at least 40 characters of a removed file still stand, by id and without the words.
--   object_id: what has them, by `kind`. document_id: the document of a comment or a suggestion.
--   passages, chars: how many runs of its words, and the longest. current_text: false when only an earlier version or a
--   recorded change has them.
--
-- knowledge_never_copied: originals that were deleted for legal reasons, which no sync and no push brings back.
--   original_key: a digest of the organisation, the kind of source and the original's id there (an id can be a path with a
--   name in it). system_key: a digest of the system it is in; null: not known any more, so it counts for every one.
--
-- requirement_sources, open_point_sides .passage_removed_at and spec_past_versions.proof_removed_at: since when the words
--   that were quoted from a removed file are gone from this row.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: three new tables and new columns.
alter table knowledge_sources add column delete_after_days smallint check (delete_after_days between 0 and 90);
alter table knowledge_files add column source_gone_at timestamptz;
alter table requirement_sources add column passage_removed_at timestamptz;
alter table open_point_sides add column passage_removed_at timestamptz;
alter table spec_past_versions add column proof_removed_at timestamptz;

update knowledge_files set source_gone_at = now() where source_state = 'withdrawn' or source_missing = 'asked';

create function knowledge_files_source_gone() returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if new.source_state is not distinct from 'withdrawn' or new.source_missing is not distinct from 'asked' then
    new.source_gone_at := coalesce(new.source_gone_at, now());
  else
    new.source_gone_at := null;
  end if;
  return new;
end
$$;
create trigger knowledge_files_source_gone before insert or update of source_state, source_missing on knowledge_files
  for each row execute function knowledge_files_source_gone();

create table knowledge_removals (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid,
  file_id uuid not null,
  reason text not null check (reason in ('source', 'legal')),
  source_id uuid,
  source_kind text check (source_kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  with_file_id uuid,
  gone_at timestamptz,
  after_days smallint check (after_days between 0 and 90),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null default now(),
  versions integer not null check (versions >= 0),
  bytes bigint not null check (bytes >= 0),
  quotes_cleared integer not null default 0 check (quotes_cleared >= 0),
  state text not null default 'removing' check (state in ('removing', 'removed')),
  removed_at timestamptz,
  tries smallint not null default 0 check (tries >= 0),
  taken_until timestamptz,
  places_state text not null default 'waiting' check (places_state in ('waiting', 'known', 'partly', 'unknown')),
  unique (org_id, id),
  unique (org_id, file_id),
  check ((state = 'removed') = (removed_at is not null)),
  check (state = 'removing' or places_state <> 'waiting'),
  check ((reason = 'source') = (after_days is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete set null (project_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete set null (source_id)
);
create index knowledge_removals_list_idx on knowledge_removals (org_id, asked_at desc, id desc);
create index knowledge_removals_open_idx on knowledge_removals (org_id, asked_at) where state = 'removing';
create index knowledge_removals_project_idx on knowledge_removals (org_id, project_id) where project_id is not null;
create index knowledge_removals_source_idx on knowledge_removals (org_id, source_id) where source_id is not null;
create index knowledge_removals_asked_by_idx on knowledge_removals (asked_by) where asked_by is not null;
alter table knowledge_removals enable row level security;
alter table knowledge_removals force row level security;
create policy org_isolation on knowledge_removals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_removals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_removals as permissive for select to nexgile_backup using (true);

create table knowledge_removal_places (
  org_id uuid not null,
  removal_id uuid not null,
  kind text not null check (kind ~ '^[a-z][a-z_]{0,39}$'),
  object_id text not null check (char_length(object_id) between 1 and 200),
  project_id uuid,
  document_id uuid,
  passages integer not null check (passages >= 1),
  chars integer not null check (chars >= 1),
  current_text boolean not null,
  primary key (org_id, removal_id, kind, object_id),
  foreign key (org_id, removal_id) references knowledge_removals (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index knowledge_removal_places_project_idx on knowledge_removal_places (org_id, project_id) where project_id is not null;
create index knowledge_removal_places_document_idx on knowledge_removal_places (org_id, document_id) where document_id is not null;
alter table knowledge_removal_places enable row level security;
alter table knowledge_removal_places force row level security;
create policy org_isolation on knowledge_removal_places
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_removal_places as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_removal_places as permissive for select to nexgile_backup using (true);

create table knowledge_never_copied (
  org_id uuid not null references organizations(id) on delete cascade,
  original_key text not null check (original_key ~ '^[0-9a-f]{64}$'),
  system_key text check (system_key ~ '^[0-9a-f]{64}$'),
  removal_id uuid not null,
  created_at timestamptz not null default now(),
  unique nulls not distinct (org_id, original_key, system_key),
  foreign key (org_id, removal_id) references knowledge_removals (org_id, id) on delete cascade
);
create index knowledge_never_copied_removal_idx on knowledge_never_copied (org_id, removal_id);
alter table knowledge_never_copied enable row level security;
alter table knowledge_never_copied force row level security;
create policy org_isolation on knowledge_never_copied
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_never_copied as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_never_copied as permissive for select to nexgile_backup using (true);
