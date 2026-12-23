-- TRC-2 (#927): what became of the words a requirement quotes when its knowledge file changes
-- (apps/platform-api/src/specs/source-changes, docs/specs/sources.md).
--
-- knowledge_version_texts: the text of a version that a later one has replaced, as its passages were (`h` the headings,
--   `t` the text), because knowledge_chunks hold the last version only. It goes with its version: when that is pruned,
--   deleted with its file, or refused. A note that is
--   written in the editor stays one version and has none of these.
--
-- requirement_source_files: one row for each source of a requirement that quotes a knowledge file, written by the job
--   knowledge.source_changed.
--   passage, passage_key: the paragraph, list item or table row that the quote stood in when somebody last said that the
--     requirement rests on it, and the digest of its words. Null when it could not be found.
--   state: `same` its words are in the file's text of today; `changed` they are not, and now_* say what stands in their
--     place (now_quote the words in place of the quote, now_passage what they stand in, now_key its digest); `gone`
--     nothing does. was: the passage before, as it is shown next to now_passage.
--   now_file_id, now_version: the file and version the passage was looked for in: the source's own file, or the one that
--     counts instead of it (knowledge_files.superseded_by).
--   read_better: the file's bytes are the same, only its text was read again (a better converter): nobody is told.
--   changed_at: since when the state is what it is.
--
-- knowledge_files.sources_due_at: since when the job has to look at the sources of the file: a new text, a new source,
--   another file that counts instead. Null: nothing to do.
--
-- knowledge_versions.change_untold: what added a new version of a file, until its text could be read and the automations that
--   wait for a changed file were told. Null: nobody has to be told.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: two new tables, two new columns, and one more value of a check.
create table knowledge_version_texts (
  org_id uuid not null,
  file_id uuid not null,
  version integer not null check (version >= 1),
  passages jsonb not null check (jsonb_typeof(passages) = 'array'),
  created_at timestamptz not null default now(),
  primary key (file_id, version),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (file_id, version) references knowledge_versions (file_id, version) on delete cascade
);
create index knowledge_version_texts_file_idx on knowledge_version_texts (org_id, file_id);
alter table knowledge_version_texts enable row level security;
alter table knowledge_version_texts force row level security;
create policy org_isolation on knowledge_version_texts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_version_texts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_version_texts as permissive for select to nexgile_backup using (true);

create table requirement_source_files (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  file_id uuid not null,
  passage text check (char_length(passage) between 1 and 3000),
  passage_key text check (passage_key ~ '^[0-9a-f]{64}$'),
  state text not null default 'same' check (state in ('same', 'changed', 'gone')),
  read_better boolean not null default false,
  was text check (char_length(was) between 1 and 3000),
  now_file_id uuid,
  now_version integer check (now_version >= 1),
  now_heading_path text[],
  now_passage text check (char_length(now_passage) between 1 and 3000),
  now_key text check (now_key ~ '^[0-9a-f]{64}$'),
  now_quote text check (char_length(now_quote) between 1 and 2000),
  changed_at timestamptz,
  checked_at timestamptz not null default now(),
  check ((state = 'same') = (changed_at is null)),
  check ((state = 'same') = (now_version is null)),
  check ((state = 'changed') = (now_passage is not null)),
  check ((now_passage is null) = (now_quote is null) and (now_passage is null) = (now_heading_path is null)),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, now_file_id) references knowledge_files (org_id, id) on delete set null (now_file_id)
);
create index requirement_source_files_source_idx on requirement_source_files (org_id, source_id);
create index requirement_source_files_file_idx on requirement_source_files (org_id, file_id);
create index requirement_source_files_now_file_idx on requirement_source_files (org_id, now_file_id) where now_file_id is not null;
-- What waits to be looked at in a project, the newest first.
create index requirement_source_files_open_idx on requirement_source_files (org_id, project_id, changed_at desc) where state <> 'same';
create index requirement_source_files_project_idx on requirement_source_files (org_id, project_id);
alter table requirement_source_files enable row level security;
alter table requirement_source_files force row level security;
create policy org_isolation on requirement_source_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_files as permissive for select to nexgile_backup using (true);

alter table knowledge_files add column sources_due_at timestamptz;
-- The files that requirements quote already: the job looks at each once and keeps the passages.
update knowledge_files f set sources_due_at = now()
where f.status <> 'deleted' and exists (select 1 from requirement_sources r where r.org_id = f.org_id and r.file_id = f.id and r.removed_at is null);

alter table knowledge_versions add column change_untold text check (change_untold in ('person', 'api', 'system'));

alter table automations drop constraint automations_trigger_check;
alter table automations add constraint automations_trigger_check check (
  jsonb_typeof(trigger) = 'object'
  and trigger->>'type' in ('schedule', 'once', 'code_push', 'document_created', 'document_edited', 'work_item_created', 'work_item_status',
                           'knowledge_file_added', 'knowledge_file_changed', 'feedback_created', 'test_case_created', 'test_case_edited',
                           'test_run_completed', 'bug_reported')
  and octet_length(trigger::text) <= 8192
) not valid;
alter table automations validate constraint automations_trigger_check;
