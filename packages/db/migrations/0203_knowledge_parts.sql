-- DRD-12: the parts of a long knowledge file while it is being read (apps/platform-api/src/knowledge/file-parts.ts): the
-- pages of a PDF, or the pieces of a long Word file or text. The job `knowledge.ingest` keeps them on the way, so that a run
-- that stops is followed by one that goes on after the last part that is here. A file that is read in a few seconds has none.
--
-- total: how many parts the file has. converter_version: the converter that read the part (reading-report.ts). markdown: its
-- text. facts: what the converter says of it otherwise: its reading notes, where its pictures are, how many letters it has,
-- the personal data found in it (kinds and counts), whether it is a scan, and why it is missing.
--
-- The rows go when the file is read, refused or failed, and with their version. Nobody reads the text here: a file's text is
-- searched and shown from `knowledge_chunks`, after every check.
create table knowledge_parts (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  part integer not null check (part >= 1),
  total integer not null check (total >= 1),
  converter_version integer,
  markdown text not null,
  facts jsonb not null,
  created_at timestamptz not null default now(),
  primary key (file_id, version, part),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (file_id, version) references knowledge_versions (file_id, version) on delete cascade
);
create index knowledge_parts_org_id_file_idx on knowledge_parts (org_id, file_id, version, part);
alter table knowledge_parts enable row level security;
alter table knowledge_parts force row level security;
create policy org_isolation on knowledge_parts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_parts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_parts as permissive for select to nexgile_backup using (true);
