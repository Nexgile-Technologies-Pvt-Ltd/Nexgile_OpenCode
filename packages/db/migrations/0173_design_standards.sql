-- DSI-2 (#1096): the company's standards for designs (apps/platform-api/src/standards/).
--
-- design_standard_settings: whether an organisation checks its designs, what the checks may cost in a day, and the
--   kinds of project its rules can be for.
-- design_standards: a knowledge file of the organisation marked as Standards, its owner, and what was read of it:
--   `file_version` and `file_changed_at` say which state of the file, `problems` what was wrong with its numbers (codes).
-- design_standard_rules: the numbered rules of a file. A rule keeps its row while its number stays in the file; new
--   words raise `revision`, and a number that went out of the file gets `retired_at`. Level, kinds and owner are the
--   organisation's (`level_set`: a person chose the level, else the words say it).
-- design_standard_checks: one run of a check on one design: which rules, which text (`text_sha256`), the agent job.
-- design_standard_results: what the last check of a rule said about a design, one row for each design and rule. It
--   counts while the design's text and the rule's revision are still the same.
-- design_standard_exceptions: a rule a project or one design may break until a day, asked for with a reason and
--   approved by the rule's owner.
-- spec_projects.standards_kinds: which of the organisation's kinds of project a project is.
--
-- Rows go with their organisation, file, project and design (`cascade`); a deleted person leaves them (`set null`).
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies. Expand only: six new tables and one column with a constant default that nothing before this release reads.
create table design_standard_settings (
  org_id uuid primary key references organizations(id) on delete cascade,
  enabled boolean not null default false,
  -- Designs changed after this are checked; null while it was never turned on.
  enabled_at timestamptz,
  daily_cost_usd numeric(8, 2) not null default 5.00 check (daily_cost_usd between 0.10 and 1000),
  kinds text[] not null default '{}' check (cardinality(kinds) <= 20),
  version int not null default 1 check (version >= 1),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null
);
create index design_standard_settings_updated_by_idx on design_standard_settings (updated_by) where updated_by is not null;
create index design_standard_settings_enabled_idx on design_standard_settings (org_id) where enabled;
alter table design_standard_settings enable row level security;
alter table design_standard_settings force row level security;
create policy org_isolation on design_standard_settings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standard_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standard_settings as permissive for select to nexgile_backup using (true);

create table design_standards (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  file_id uuid not null,
  owner_id uuid references users(id) on delete set null,
  -- `reading` until the file was read once; `unreadable` while it has no text (refused, failed, no rule in it).
  status text not null default 'reading' check (status in ('reading', 'ready', 'unreadable')),
  file_version int check (file_version >= 1),
  file_changed_at timestamptz,
  problems jsonb not null default '[]' check (jsonb_typeof(problems) = 'array' and octet_length(problems::text) <= 8192),
  read_at timestamptz,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, file_id),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index design_standards_owner_idx on design_standards (owner_id) where owner_id is not null;
create index design_standards_created_by_idx on design_standards (created_by) where created_by is not null;
alter table design_standards enable row level security;
alter table design_standards force row level security;
create policy org_isolation on design_standards
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standards as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standards as permissive for select to nexgile_backup using (true);

create table design_standard_rules (
  id uuid primary key,
  org_id uuid not null,
  standard_id uuid not null,
  number text not null check (number ~ '^[0-9]{1,4}([.][0-9]{1,3}){0,3}$'),
  -- Its place in the file.
  position int not null check (position >= 0),
  text text not null check (char_length(text) between 1 and 2000),
  level text not null check (level in ('must', 'should')),
  level_set boolean not null default false,
  kinds text[] not null default '{}' check (cardinality(kinds) <= 20),
  -- Null: the owner of the file's rules.
  owner_id uuid references users(id) on delete set null,
  revision int not null default 1 check (revision >= 1),
  changed_at timestamptz not null,
  retired_at timestamptz,
  created_at timestamptz not null,
  unique (org_id, id),
  unique (standard_id, number),
  foreign key (org_id, standard_id) references design_standards (org_id, id) on delete cascade
);
create index design_standard_rules_standard_idx on design_standard_rules (org_id, standard_id, position);
create index design_standard_rules_owner_idx on design_standard_rules (owner_id) where owner_id is not null;
alter table design_standard_rules enable row level security;
alter table design_standard_rules force row level security;
create policy org_isolation on design_standard_rules
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standard_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standard_rules as permissive for select to nexgile_backup using (true);

create table design_standard_checks (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  job_id uuid,
  cause text not null check (cause in ('edited', 'approval', 'rules_changed', 'person')),
  status text not null check (status in ('running', 'done', 'failed')),
  -- Why a check failed: the agent job's error code, or the code of the refusal that kept it from starting.
  reason text check (char_length(reason) <= 80),
  rule_ids uuid[] not null check (cardinality(rule_ids) between 1 and 60),
  rule_revisions int[] not null,
  text_sha256 text not null check (text_sha256 ~ '^[0-9a-f]{64}$'),
  requested_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  finished_at timestamptz,
  check (cardinality(rule_ids) = cardinality(rule_revisions)),
  check ((status = 'running') = (finished_at is null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, job_id) references agent_jobs (org_id, id) on delete set null (job_id)
);
-- A design's checks, newest first, and the one that runs (at most one).
create index design_standard_checks_document_idx on design_standard_checks (org_id, document_id, created_at desc);
create unique index design_standard_checks_running_key on design_standard_checks (org_id, document_id) where status = 'running';
create index design_standard_checks_project_idx on design_standard_checks (org_id, project_id);
create index design_standard_checks_job_idx on design_standard_checks (org_id, job_id) where job_id is not null;
create index design_standard_checks_requested_by_idx on design_standard_checks (requested_by) where requested_by is not null;
alter table design_standard_checks enable row level security;
alter table design_standard_checks force row level security;
create policy org_isolation on design_standard_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standard_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standard_checks as permissive for select to nexgile_backup using (true);

create table design_standard_results (
  org_id uuid not null,
  document_id uuid not null,
  rule_id uuid not null,
  rule_revision int not null check (rule_revision >= 1),
  verdict text not null check (verdict in ('keeps', 'breaks', 'unclear', 'not_applicable')),
  passage text check (char_length(passage) between 1 and 600),
  why text check (char_length(why) between 1 and 500),
  doubt text check (doubt in ('not_answered', 'passage_not_found')),
  text_sha256 text not null check (text_sha256 ~ '^[0-9a-f]{64}$'),
  checked_at timestamptz not null,
  -- The comment thread that says the rule is broken.
  thread_id uuid references spec_comment_threads(id) on delete set null,
  check (verdict <> 'breaks' or passage is not null),
  primary key (org_id, document_id, rule_id),
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references design_standard_rules (org_id, id) on delete cascade
);
create index design_standard_results_rule_idx on design_standard_results (org_id, rule_id, verdict);
create index design_standard_results_thread_idx on design_standard_results (thread_id) where thread_id is not null;
alter table design_standard_results enable row level security;
alter table design_standard_results force row level security;
create policy org_isolation on design_standard_results
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standard_results as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standard_results as permissive for select to nexgile_backup using (true);

create table design_standard_exceptions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  -- Null: every design of the project.
  document_id uuid,
  rule_id uuid not null,
  reason text not null check (char_length(reason) between 1 and 2000),
  -- The last day it counts, in UTC.
  until date not null,
  state text not null default 'requested' check (state in ('requested', 'approved', 'rejected', 'withdrawn', 'ended')),
  requested_by uuid references users(id) on delete set null,
  requested_at timestamptz not null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  note text check (char_length(note) between 1 and 1000),
  -- When the project was asked, before the end, and when the end was noted.
  reminded_at timestamptz,
  ended_at timestamptz,
  version int not null default 1 check (version >= 1),
  check (state not in ('approved', 'rejected') or decided_at is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, rule_id) references design_standard_rules (org_id, id) on delete cascade
);
-- One request at a time for a rule and what it is about, and one that counts.
create unique index design_standard_exceptions_requested_key on design_standard_exceptions (org_id, rule_id, project_id, document_id) nulls not distinct where state = 'requested';
create unique index design_standard_exceptions_approved_key on design_standard_exceptions (org_id, rule_id, project_id, document_id) nulls not distinct where state = 'approved';
create index design_standard_exceptions_project_idx on design_standard_exceptions (org_id, project_id, requested_at desc);
create index design_standard_exceptions_document_idx on design_standard_exceptions (org_id, document_id) where document_id is not null;
create index design_standard_exceptions_until_idx on design_standard_exceptions (until) where state = 'approved';
create index design_standard_exceptions_requested_by_idx on design_standard_exceptions (requested_by) where requested_by is not null;
create index design_standard_exceptions_decided_by_idx on design_standard_exceptions (decided_by) where decided_by is not null;
alter table design_standard_exceptions enable row level security;
alter table design_standard_exceptions force row level security;
create policy org_isolation on design_standard_exceptions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on design_standard_exceptions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on design_standard_exceptions as permissive for select to nexgile_backup using (true);

alter table spec_projects add column standards_kinds text[] not null default '{}';
alter table spec_projects add constraint spec_projects_standards_kinds_check check (cardinality(standards_kinds) <= 20) not valid;
alter table spec_projects validate constraint spec_projects_standards_kinds_check;
