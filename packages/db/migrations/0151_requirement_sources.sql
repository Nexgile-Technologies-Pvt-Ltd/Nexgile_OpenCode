-- TRC-1: the sources of a requirement (apps/platform-api/src/specs/requirement-sources.ts, docs/specs/sources.md):
-- where a criterion, a requirement or another heading of a spec document comes from, with the version of the source
-- and the words it rests on.
--
-- requirement_sources: one source of one place of a document. `anchor` is the place: a criterion's or requirement's ID
-- as the document writes it (`1.2`, `REQ-CHK-003`), else `#` and the heading's slug. `anchor_text` holds the words of
-- that place when they were last read, so that a source follows its sentence when the text is renumbered, moved or
-- reworded (in the transaction that stores the document's new Markdown); `anchor_gone_at` is set while the document
-- has no such place (a deleted criterion keeps its rows, and gets them back when it comes back).
--
-- What it names, by `kind`: a knowledge file's version (`file_id`, `file_version`), a file attached to a chat, a work
-- item or a comment (`ref_id`), a web page (`url`), or what a person said (`statement`: the words are in `quote`).
-- `quote` is the passage in the source's own words, found by the server in the text of that version, with its
-- SHA-256; null where none is needed or known (a work item, a comment, a source found in an old suggestion's note).
-- `label`: a web page's title, a work item's key, or the name of a file that is not here: one deleted since, or one an
-- imported spec named that this project does not have (`missing_file_id`: the id it had there). Reading checks the
-- reader's right on what is named each time; nothing here says who may read.
--
-- A source an agent or person names with a suggestion waits with it: `activated_at` is null until the suggestion is
-- accepted, in the same transaction as the text, and the row is deleted when it is rejected, withdrawn or outdated.
-- `text_changed`: the suggestion's words were changed before it was accepted. A source is never edited; one taken away
-- keeps its row (`removed_at`), so that older versions of the document still show it.
--
-- spec_document_versions.requirement_sources: the sources that counted when a version was written, as
-- `[{ "id", "a": anchor }]` (the row holds the rest, which never changes); empty for the versions before this release.
--
-- People: created_by and removed_by become null when the person is deleted. Tenant convention: org_id, row-level
-- security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with
-- org_id. Rows go with their organisation, project and document; a knowledge file that is purged leaves its sources
-- without the file. Expand only: a constant default, so no table is rewritten.

create table requirement_sources (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null default '' check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  kind text not null check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement')),
  file_id uuid,
  file_version integer check (file_version >= 1),
  missing_file_id uuid,
  ref_id uuid,
  url text check (char_length(url) between 1 and 2000),
  label text check (char_length(label) between 1 and 300),
  heading_path text[] not null default '{}' check (cardinality(heading_path) <= 12),
  quote text check (char_length(quote) between 1 and 1000),
  quote_sha256 text check (quote_sha256 ~ '^[0-9a-f]{64}$'),
  origin text not null default 'named' check (origin in ('named', 'note', 'imported')),
  suggestion_id uuid,
  text_changed boolean not null default false,
  source text not null check (source in ('person', 'agent', 'automation', 'mcp', 'api')),
  source_ref jsonb check (source_ref is null or (jsonb_typeof(source_ref) = 'object' and pg_column_size(source_ref) <= 2048)),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  removed_at timestamptz,
  removed_by uuid references users(id) on delete set null,
  unique (org_id, id),
  check ((quote is null) = (quote_sha256 is null)),
  check (kind <> 'web' or url is not null),
  check (kind <> 'statement' or quote is not null),
  check (kind = 'knowledge' or (file_id is null and file_version is null and missing_file_id is null)),
  check (activated_at is not null or removed_at is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, suggestion_id) references spec_suggestions (org_id, id) on delete set null (suggestion_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete set null (file_id)
);
-- A document's sources that count or wait (the marks, the panel, following the text).
create index requirement_sources_document_idx on requirement_sources (org_id, document_id, anchor) where removed_at is null;
-- A suggestion's sources (its decision).
create index requirement_sources_suggestion_idx on requirement_sources (org_id, suggestion_id) where suggestion_id is not null;
-- The requirements that rest on a file (and the purge of the file).
create index requirement_sources_file_idx on requirement_sources (org_id, file_id) where file_id is not null;
create index requirement_sources_project_idx on requirement_sources (org_id, project_id);
-- What a person named or removed (their export, and what goes when they are deleted).
create index requirement_sources_created_by_idx on requirement_sources (created_by) where created_by is not null;
create index requirement_sources_removed_by_idx on requirement_sources (removed_by) where removed_by is not null;
alter table requirement_sources enable row level security;
alter table requirement_sources force row level security;
create policy org_isolation on requirement_sources
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_sources as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_sources as permissive for select to nexgile_backup using (true);

alter table spec_document_versions add column requirement_sources jsonb not null default '[]' check (jsonb_typeof(requirement_sources) = 'array');
