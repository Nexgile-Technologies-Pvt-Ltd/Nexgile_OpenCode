-- JSY-5: the history a document had before Nexgile (apps/platform-api/src/specs/past-versions, docs/specs/past-versions.md).
--
-- spec_past_versions: one earlier version, or one approval, of a document as another system, a file or a table says it.
-- A table of its own beside spec_document_versions and spec_phase_approvals: nothing here is a version anybody can
-- restore or compare, and nothing that asks for a phase's approvals can count one of these.
--
-- `state`: `proposed` is what the agent read in a file or a connected source listed, and waits for a person;
-- `taken_over` was confirmed by one and is never changed afterwards, only deleted. `origin`: `file` (read by the agent),
-- `source` (a connected document system), `table` (a CSV file), `person` (written by hand).
-- `dated_on` is the day the version was made and `dated_at` the moment, when the source knows it; `approved_on` the day
-- of the approval. The service takes no day after the day the document was made here (UTC).
-- `author` and `approved_by` are names as text, as the original has them, never users. `quote` is the row or line they
-- stand in. `names_left_out`: the person who took the entry over left the names (and the quote) out.
--
-- The proof is a version of a knowledge file, with its name and the SHA-256 of its bytes kept here, or an address.
-- While an entry names a file, the file cannot be deleted and that version of it is not cleaned up (knowledge/files.ts,
-- knowledge/ingest.ts); `on delete set null` is for the project's or the organisation's own end.
--
-- People: asked_by and taken_over_by become null when the person is deleted. Tenant convention: org_id, row-level
-- security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with
-- org_id. Rows go with their document, project and organisation; a document a release holds takes them along when the
-- purge keeps its versions (releases/hold.ts). Expand only.
create table spec_past_versions (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  state text not null check (state in ('proposed', 'taken_over')),
  origin text not null check (origin in ('file', 'source', 'table', 'person')),
  version_label text check (char_length(version_label) between 1 and 100),
  dated_on date,
  dated_at timestamptz,
  author text check (char_length(author) between 1 and 200),
  approved_by text check (char_length(approved_by) between 1 and 200),
  approved_on date,
  meaning text check (char_length(meaning) between 1 and 200),
  quote text check (char_length(quote) between 1 and 600),
  source_name text check (char_length(source_name) between 1 and 100),
  names_left_out boolean not null default false,
  proof_file_id uuid,
  proof_file_version integer check (proof_file_version >= 1),
  proof_file_name text check (char_length(proof_file_name) between 1 and 255),
  proof_sha256 text check (proof_sha256 ~ '^[0-9a-f]{64}$'),
  proof_url text check (char_length(proof_url) between 1 and 2000),
  -- The agent job that proposed it.
  job_id uuid references agent_jobs(id) on delete set null,
  asked_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  taken_over_by uuid references users(id) on delete set null,
  taken_over_at timestamptz,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, proof_file_id) references knowledge_files (org_id, id) on delete set null (proof_file_id),
  check ((state = 'taken_over') = (taken_over_at is not null)),
  check (state = 'proposed' or dated_on is not null or approved_on is not null),
  check (not names_left_out or (author is null and approved_by is null and quote is null)),
  check (proof_file_id is null or (proof_file_version is not null and proof_file_name is not null and proof_sha256 is not null))
);
create index spec_past_versions_document_idx on spec_past_versions (org_id, document_id, state);
create index spec_past_versions_project_idx on spec_past_versions (org_id, project_id);
create index spec_past_versions_file_idx on spec_past_versions (org_id, proof_file_id) where proof_file_id is not null;
create index spec_past_versions_job_idx on spec_past_versions (job_id) where job_id is not null;
alter table spec_past_versions enable row level security;
alter table spec_past_versions force row level security;
create policy org_isolation on spec_past_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_past_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_past_versions as permissive for select to nexgile_backup using (true);
