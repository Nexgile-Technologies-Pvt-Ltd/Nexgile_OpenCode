-- SRC-13 (#916): threads of a chat that people save as knowledge (apps/platform-api/src/knowledge/threads,
-- docs/specs/connect-slack.md).
--
-- knowledge_threads: one row for each thread that somebody sent to a project, of the project's source of that chat. The sync of
-- the source reads each of them again, so the file is as the thread is now. external_id names the thread at the chat
-- (Slack: `<channel>/<time of its first message>`) and is the file's external_id too; url leads to it there. The row goes when
-- the file is deleted here, so a thread that somebody took away does not come back. Never a word of what was written.
--
-- saved_by, saved_at: who sent it last, and when (50 a day for one person). due: it was sent and no sync has read it since, so the
-- next run begins with it. looked_in: the run that read it last, which finds it again when it asks for the same page once more.
--
-- knowledge_connections_workspace: what Slack sends us names the workspace, before an organisation is known.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- keys starting with org_id; area_limit (SGN-7) by the source's project. Everything goes with the source. Expand only.
create table knowledge_threads (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  url text check (char_length(url) between 1 and 2048),
  saved_by uuid references users (id) on delete set null,
  saved_at timestamptz not null,
  due boolean not null default true,
  looked_in uuid,
  unique (org_id, source_id, external_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
-- The threads of a source in the order they came, which is how a sync reads them.
create index knowledge_threads_source_idx on knowledge_threads (org_id, source_id, id);
create index knowledge_threads_due_idx on knowledge_threads (org_id, source_id) where due;
create index knowledge_threads_day_idx on knowledge_threads (org_id, saved_by, saved_at) where saved_by is not null;
create index knowledge_threads_saved_by_idx on knowledge_threads (saved_by) where saved_by is not null;
alter table knowledge_threads enable row level security;
alter table knowledge_threads force row level security;
create policy org_isolation on knowledge_threads
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_threads as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_threads as permissive for select to nexgile_backup using (true);
create policy area_limit on knowledge_threads as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.knowledge_sources parent where parent.org_id = knowledge_threads.org_id and parent.id = knowledge_threads.source_id));

create index knowledge_connections_workspace on knowledge_connections ((config ->> 'workspaceId')) where config ? 'workspaceId';
