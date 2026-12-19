-- SPJ-1: a project copied from another one (apps/platform-api/src/specs/project-copy.ts).
--
-- spec_project_copies: one row per **Copy project**, written as the copy goes. The new project is made first (its own
-- transaction), then each part the person chose (product, steering and design documents, skills, templates,
-- automations, labels, phases, settings) is copied in a transaction of its own, and `done` and `counts` grow after
-- each one. A part that fails stops the copy: `status` is `failed`, `failed_part` and `error` (an error code) say
-- which and why, the parts before it stay copied. The row is how the person, the new project and the API know what
-- the copy holds. It goes with either project (a cascade from each).
--
-- `parts` and `done` hold part names from the API's list; `counts` an object of part name to the number of rows
-- copied and skipped (`{"automations": {"copied": 2, "skipped": 1}}`), never a name or a text.
create table spec_project_copies (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  source_project_id uuid not null,
  project_id uuid not null,
  parts text[] not null check (cardinality(parts) between 1 and 20),
  done text[] not null default '{}' check (cardinality(done) <= 20),
  status text not null default 'running' check (status in ('running', 'done', 'failed')),
  failed_part text check (length(failed_part) between 1 and 40),
  error text check (length(error) between 1 and 64),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object' and pg_column_size(counts) <= 8192),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'failed' or failed_part is not null),
  unique (org_id, id),
  foreign key (org_id, source_project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create unique index spec_project_copies_project_key on spec_project_copies (org_id, project_id);
create index spec_project_copies_source_idx on spec_project_copies (org_id, source_project_id, created_at);
alter table spec_project_copies enable row level security;
alter table spec_project_copies force row level security;
create policy org_isolation on spec_project_copies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_project_copies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_project_copies as permissive for select to nexgile_backup using (true);
