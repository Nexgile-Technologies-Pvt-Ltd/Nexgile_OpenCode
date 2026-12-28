-- PGE-7 (#1886): the one-page summary for people who decide (apps/platform-api/src/specs/summaries, docs/specs/one-page-summary.md).
--
-- document_summaries: what a product document is that the agent wrote as a summary, beside its text, which is the document's own.
-- of_kind, of_id: what it sums up: the product (of_id null), a folder of the specification or a spec. No foreign key: a summary outlives
-- both, and says that what it is about is gone. sources: [{"kind", "id", "mark", "path"}], at most 40: what its statements rest on, with a
-- mark of each as it was at compared_at, and where the links to it lead. A mark is a hash and never a word of the source. confirmed_*: a
-- person said that it is right; confirmed_sha256 is the text they said it of, so that a text of later is a draft again. suggesting_since:
-- somebody's agent is writing the suggestions that bring it up to date, for a minute at most, so that two at once do not write them twice.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, area_limit and
-- private_area policies. It goes with its document. People become null. Expand only: a new table.
create table document_summaries (
  document_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  of_kind text not null check (of_kind in ('product', 'folder', 'spec')),
  of_id uuid,
  sources jsonb not null check (jsonb_typeof(sources) = 'array' and jsonb_array_length(sources) <= 40),
  made_by uuid references users (id) on delete set null,
  made_at timestamptz not null,
  compared_at timestamptz not null,
  confirmed_by uuid references users (id) on delete set null,
  confirmed_at timestamptz,
  confirmed_sha256 text check (confirmed_sha256 ~ '^[0-9a-f]{64}$'),
  suggesting_since timestamptz,
  check ((of_kind = 'product') = (of_id is null)),
  check ((confirmed_at is null) = (confirmed_sha256 is null)),
  check (confirmed_at is not null or confirmed_by is null),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index document_summaries_document_idx on document_summaries (org_id, document_id);
create index document_summaries_project_idx on document_summaries (org_id, project_id, of_kind, of_id);
create index document_summaries_made_by_idx on document_summaries (made_by) where made_by is not null;
create index document_summaries_confirmed_by_idx on document_summaries (confirmed_by) where confirmed_by is not null;

alter table document_summaries enable row level security;
alter table document_summaries force row level security;
create policy org_isolation on document_summaries using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on document_summaries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on document_summaries as permissive for select to nexgile_backup using (true);
create policy area_limit on document_summaries as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or document_id in (select public.area_documents()));
create policy private_area on document_summaries as restrictive for select to nexgile_app
  using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()));

-- A file of one page fails for a reason of its own: `not_one_page`, when the text does not fit in the smallest type.
alter table spec_document_files drop constraint spec_document_files_failure_check;
alter table spec_document_files add constraint spec_document_files_failure_check
  check (failure in ('gone', 'too_large', 'timeout', 'no_font', 'not_one_page', 'failed')) not valid;
alter table spec_document_files validate constraint spec_document_files_failure_check;
