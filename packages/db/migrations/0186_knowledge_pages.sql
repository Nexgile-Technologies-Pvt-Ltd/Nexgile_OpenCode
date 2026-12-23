-- DRD-5: the pages of a knowledge file whose text is partly in pictures (apps/platform-api/src/knowledge/file-pages.ts):
-- a PDF with scanned pages, one row for each of its pages, and an image file, which is one page. The job
-- `knowledge.recognise` reads the pages that wait, one after the other, and the file's text is put together from the
-- rows, so that a stopped job goes on with the next page and a file that is converted again keeps what was read.
--
-- state: `text` (the file has the page's text), `waiting` (a scan that is still to be read), `read`, `failed` (it could not
-- be read) or `left_out` (past KNOWLEDGE_OCR_MAX_PAGES). text: what the file itself has on the page. read_text and
-- confidence: what text recognition read, and how sure it was, 0 to 100.
--
-- The rows go with their version, and with a file that is refused.
create table knowledge_pages (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  page integer not null check (page >= 1),
  state text not null check (state in ('text', 'waiting', 'read', 'failed', 'left_out')),
  text text not null default '',
  read_text text check (char_length(read_text) <= 100000),
  confidence real check (confidence between 0 and 100),
  read_at timestamptz,
  primary key (file_id, version, page),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (file_id, version) references knowledge_versions (file_id, version) on delete cascade,
  check ((state = 'read') = (read_text is not null and confidence is not null))
);
create index knowledge_pages_org_id_file_idx on knowledge_pages (org_id, file_id, version);
-- The scans that still wait, for the job that starts reading them again.
create index knowledge_pages_waiting on knowledge_pages (file_id, version) where state = 'waiting';
alter table knowledge_pages enable row level security;
alter table knowledge_pages force row level security;
create policy org_isolation on knowledge_pages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_pages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_pages as permissive for select to nexgile_backup using (true);
