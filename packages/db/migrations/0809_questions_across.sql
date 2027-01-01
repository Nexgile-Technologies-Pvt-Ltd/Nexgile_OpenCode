-- ACR-3 (#2458): one question over several sources (apps/platform-api/src/company-map/across, docs/cloud/questions-over-several-sources.md). Behind cloud.company_map, off.
--
-- data_questions_across: the question as it was written, with the names of the company map, and what became of it. map_version_at: the version of the map that it was worked out with. uses: the
--   entries that it rests on, [{kind, id, title}]. parts: what each source was asked about, its state, and the sums of its questions, [{id, connectionId, name, title, …}]; the questions
--   themselves stand in data_questions. together: what the closed process took, {ms, bytes, memoryBytes}. seen_at: when somebody last waited for it, so that one that was lost ends. Kept for
--   180 days, as data_questions. Never a row of a source, and never a key that went from one part to the next.
--
-- data_questions.across_id, part: this question was one for a part of such a question. It goes with it. The index for that is in 0810_questions_across_index.sql.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a new table, and two columns that are null.
create table data_questions_across (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  user_id uuid references users (id) on delete set null,
  workspace_id uuid references workspaces (id) on delete set null,
  session_id text check (char_length(session_id) between 1 and 200),
  chat_id text check (char_length(chat_id) between 1 and 200),
  title text not null check (char_length(title) between 1 and 120),
  question text not null check (char_length(question) between 1 and 6000),
  state text not null check (state in ('running', 'ok', 'refused', 'over_limit', 'failed', 'stopped')),
  reason text check (char_length(reason) between 1 and 60),
  message text check (char_length(message) <= 2000),
  map_version_at timestamptz,
  uses json not null default '[]' check (json_typeof(uses) = 'array'),
  parts json not null default '[]' check (json_typeof(parts) = 'array'),
  together json,
  row_count integer check (row_count >= 0),
  ms integer check (ms >= 0),
  asked_at timestamptz not null,
  seen_at timestamptz not null,
  primary key (org_id, id)
);
create index data_questions_across_workspace_idx on data_questions_across (org_id, workspace_id, asked_at desc, id desc) where workspace_id is not null;
create index data_questions_across_workspace_only_idx on data_questions_across (workspace_id) where workspace_id is not null;
create index data_questions_across_user_idx on data_questions_across (user_id, asked_at) where user_id is not null;
create index data_questions_across_running_idx on data_questions_across (seen_at) where state = 'running';
create index data_questions_across_asked_idx on data_questions_across (asked_at);

alter table data_questions_across enable row level security;
alter table data_questions_across force row level security;
create policy org_isolation on data_questions_across using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_questions_across as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_questions_across as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_questions_across as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table data_questions
  add column across_id uuid,
  add column part text check (char_length(part) between 1 and 10);
alter table data_questions add constraint data_questions_across_fk foreign key (org_id, across_id) references data_questions_across (org_id, id) on delete cascade not valid;
alter table data_questions validate constraint data_questions_across_fk;
