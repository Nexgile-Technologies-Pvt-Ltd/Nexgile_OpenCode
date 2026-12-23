-- TRC-5: who keeps a knowledge file, and the questions that were sent to them (apps/platform-api/src/knowledge/owners,
-- apps/platform-api/src/specs/source-questions).
--
-- knowledge_files.owner_user_id, owner_label: what counts: the member who keeps it, or a role, a team or a name of
--     somebody without an account here; both null: nobody is known. A person's word (owner_set_at is set, also when they said
--     that nobody keeps it), else the source's (owner_source_user_id, owner_source_label).
--   owner_set_at, owner_set_by: when a person said it, and who.
--   owner_source_ref: what the source names its owner by: an account's id there, never an address. owner_source_at: when the
--     source was last asked who that is; null: not yet for this ref.
--   An address that a source tells is compared with the members' while the sync runs. It is stored nowhere.
--
-- knowledge_source_nodes.owner_ref, owner_name: the same of a page while the source is listed.
--
-- knowledge_connections.owner_column: the column of a SharePoint library that names the owner of a file, by its internal
--     name, where an Admin said so. owner_column_at: when that changed; a run that began before it is followed by one that
--     lists everything again.
--
-- source_questions: a question about what one source of a requirement says, sent to one person as a comment thread.
--   reason: why it went to `to_user_id`: `owner` (they keep the file), `no_account` (its owner has none here),
--     `no_access` (its owner may not read the project) or `no_owner`. For the last three it went to the spec's author, and
--     owner_label has what is known of the owner. Whether it was answered is read from the thread, never stored.
--   reminders: how many the person got; 2: no further one comes.
--
-- requirement_sources.said_by, said_at: of a statement that was taken from a comment (`ref_id`), who wrote it and when.
--
-- People become null when they are deleted. Expand only: new columns without a rewrite, foreign keys added `not valid` and
-- validated afterwards. The indexes on the older tables are in
-- 0278_knowledge_owners_index.sql, built concurrently.
alter table knowledge_files add column owner_user_id uuid;
alter table knowledge_files add column owner_label text check (char_length(owner_label) between 1 and 200);
alter table knowledge_files add column owner_set_at timestamptz;
alter table knowledge_files add column owner_set_by uuid;
alter table knowledge_files add column owner_source_ref text check (char_length(owner_source_ref) between 1 and 300);
alter table knowledge_files add column owner_source_user_id uuid;
alter table knowledge_files add column owner_source_label text check (char_length(owner_source_label) between 1 and 200);
alter table knowledge_files add column owner_source_at timestamptz;
alter table knowledge_files add constraint knowledge_files_owner_user_id_fkey foreign key (owner_user_id) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_owner_user_id_fkey;
alter table knowledge_files add constraint knowledge_files_owner_set_by_fkey foreign key (owner_set_by) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_owner_set_by_fkey;
alter table knowledge_files add constraint knowledge_files_owner_source_user_id_fkey foreign key (owner_source_user_id) references users (id) on delete set null not valid;
alter table knowledge_files validate constraint knowledge_files_owner_source_user_id_fkey;

alter table knowledge_source_nodes add column owner_ref text check (char_length(owner_ref) between 1 and 300);
alter table knowledge_source_nodes add column owner_name text check (char_length(owner_name) between 1 and 200);

alter table knowledge_connections add column owner_column text check (char_length(owner_column) between 1 and 64);
alter table knowledge_connections add column owner_column_at timestamptz;

alter table requirement_sources add column said_by uuid;
alter table requirement_sources add column said_at timestamptz;
alter table requirement_sources add constraint requirement_sources_said_by_fkey foreign key (said_by) references users (id) on delete set null not valid;
alter table requirement_sources validate constraint requirement_sources_said_by_fkey;

create table source_questions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  source_id uuid not null,
  thread_id uuid not null,
  asked_by uuid references users (id) on delete set null,
  to_user_id uuid references users (id) on delete set null,
  reason text not null check (reason in ('owner', 'no_account', 'no_access', 'no_owner')),
  owner_label text check (char_length(owner_label) between 1 and 200),
  asked_at timestamptz not null,
  reminders smallint not null default 0 check (reminders between 0 and 2),
  unique (org_id, id),
  unique (org_id, thread_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete cascade
);
create index source_questions_project_idx on source_questions (org_id, project_id, asked_at);
create index source_questions_source_idx on source_questions (org_id, source_id);
create index source_questions_document_idx on source_questions (org_id, document_id);
-- The worker's read across organisations: who waits for a reminder.
create index source_questions_remind_idx on source_questions (asked_at) where reminders < 2 and to_user_id is not null;
create index source_questions_to_user_idx on source_questions (to_user_id) where to_user_id is not null;
create index source_questions_asked_by_idx on source_questions (asked_by) where asked_by is not null;
alter table source_questions enable row level security;
alter table source_questions force row level security;
create policy org_isolation on source_questions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on source_questions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on source_questions as permissive for select to nexgile_backup using (true);
