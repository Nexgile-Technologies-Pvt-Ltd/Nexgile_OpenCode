-- TRC-6 (#933): the page a passage of a knowledge file is on, and the passages that an address leads to
-- (apps/platform-api/src/knowledge/passages, docs/specs/knowledge.md).
--
-- knowledge_chunks.page: the page of the file that the passage starts on, counted from 1; null for a file without pages, and
-- for one that was read before this release. The texts of earlier versions (knowledge_version_texts.passages) hold it as `p`.
--
-- knowledge_passages: what an answer of the agent cites. The address of a passage names its row; the passage is looked for by
-- its words in the text of the version it is asked in, never by its position, so it is found again when the file is read anew.
-- No words: only the heading above it is known.
--
-- Expand only.
alter table knowledge_chunks add column page integer check (page >= 1);

create table knowledge_passages (
  id uuid primary key,
  org_id uuid not null,
  file_id uuid not null,
  version integer not null check (version >= 1),
  heading_path text[] not null default '{}',
  quote text check (char_length(quote) between 1 and 1000),
  -- sha256 of the headings and the words: the same passage of a version has one row
  key text not null check (char_length(key) = 64),
  created_at timestamptz not null default now(),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create unique index knowledge_passages_once on knowledge_passages (org_id, file_id, version, key);
create index knowledge_passages_file_idx on knowledge_passages (org_id, file_id);
alter table knowledge_passages enable row level security;
alter table knowledge_passages force row level security;
create policy org_isolation on knowledge_passages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_passages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_passages as permissive for select to nexgile_backup using (true);
