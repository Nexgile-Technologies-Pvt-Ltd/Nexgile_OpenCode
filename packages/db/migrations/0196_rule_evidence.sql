-- RUL-1 (#992): where in the code a rule comes from, and the ids of rules (apps/platform-api/src/specs/rule-evidence/,
-- apps/platform-api/src/specs/rule-ids.ts, docs/specs/rule-evidence.md).
--
-- requirement_source_code: what a source of the kind `code` names (one row for each such row of `requirement_sources`,
-- which holds its place, its suggestion and its people): the lines `line_from` to `line_to` of a file of a connected
-- repository at `commit_sha` (null while nobody said which and the host has not answered: the check then takes the head
-- of the default branch). `repository_id` is the project's connection, null once it was taken away; `repository` its
-- full name, which stays. `lines`: the file's own lines, at most 20, credentials masked; for one that was not checked
-- yet what the agent copied, null when it copied nothing (an import). `routine` and `part`: the function they are in, and
-- a word for what they show ("the limit"). `blob_sha`: the file's Git blob, so that a push that does not touch the file
-- is seen without reading it.
--
-- state: `unchecked` the host did not answer yet; `checked` the lines hold the words; `wrong` they do not, found out
-- later; `changed` a push changed them, `gone` a push took the file or the lines away (RUL-1.2).
--
-- feature_rule_prefixes: the highest number given under each prefix of rule ids in a project (`REQ-BIL-014`: `BIL`, 14),
-- so that an id is never given twice, also not after its rule was removed or its suggestion rejected. document_id: the
-- feature that took the prefix first; null once that one is deleted, and the numbers go on.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: two new tables, and one more value of a check.
alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;

-- What two sources of the same code have in common is kept as their `quote_sha256` (repository, file, lines and words).
alter table requirement_sources drop constraint requirement_sources_check;
alter table requirement_sources add constraint requirement_sources_quote_sha256_with_quote
  check (kind = 'code' or (quote is null) = (quote_sha256 is null)) not valid;
alter table requirement_sources validate constraint requirement_sources_quote_sha256_with_quote;

create table requirement_source_code (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  repository_id uuid,
  repository text not null check (char_length(repository) between 1 and 512),
  path text not null check (char_length(path) between 1 and 1024),
  line_from integer not null check (line_from >= 1),
  line_to integer not null check (line_to >= line_from and line_to - line_from < 20),
  commit_sha text check (commit_sha ~ '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'),
  blob_sha text check (blob_sha ~ '^(?:[0-9a-f]{40}|[0-9a-f]{64})$'),
  routine text check (char_length(routine) between 1 and 200),
  part text check (char_length(part) between 1 and 80),
  lines text check (char_length(lines) between 1 and 5000),
  state text not null default 'unchecked' check (state in ('unchecked', 'checked', 'wrong', 'changed', 'gone')),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((state = 'unchecked') = (checked_at is null)),
  check (state in ('unchecked', 'wrong') or (commit_sha is not null and lines is not null)),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
-- The evidence in one connected repository (a push, and the foreign key's `set null`).
create index requirement_source_code_repository_idx on requirement_source_code (org_id, repository_id, path) where repository_id is not null;
create index requirement_source_code_source_idx on requirement_source_code (org_id, source_id);
create index requirement_source_code_project_idx on requirement_source_code (org_id, project_id);
alter table requirement_source_code enable row level security;
alter table requirement_source_code force row level security;
create policy org_isolation on requirement_source_code
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_code as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_code as permissive for select to nexgile_backup using (true);

create table feature_rule_prefixes (
  org_id uuid not null,
  project_id uuid not null,
  prefix text not null check (prefix ~ '^[A-Z][A-Z0-9-]*$' and char_length(prefix) <= 60),
  last_number integer not null default 0 check (last_number between 0 and 999999),
  document_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id, prefix),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index feature_rule_prefixes_document_idx on feature_rule_prefixes (org_id, document_id) where document_id is not null;
alter table feature_rule_prefixes enable row level security;
alter table feature_rule_prefixes force row level security;
create policy org_isolation on feature_rule_prefixes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_rule_prefixes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_rule_prefixes as permissive for select to nexgile_backup using (true);
