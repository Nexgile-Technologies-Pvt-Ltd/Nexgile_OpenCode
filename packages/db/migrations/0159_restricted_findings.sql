-- IMP-10 (#1033): security findings that named people only can see (apps/platform-api/src/specs/findings.ts).
--
-- spec_security_contacts: the people of a project new findings go to, named by a project Owner. No row: the project's
-- Owners are the contacts.
--
-- restricted_findings: a weakness of the project's code the Specs agent came across and reported with the tool
-- `report_security_finding`: what it is, where in the code, how bad (`severity`, in words) and where it stands
-- (`state`). Nothing else of the product reads this table: not the search, the activity, the exports, the MCP tools or
-- an agent's context. `reported_by` is the person whose chat or automation the agent worked for, and `source_ref` that
-- answer (`agent-chat:<chat>:<answer>`). `work_item_id` is the item somebody made from it.
--
-- restricted_finding_people: who may see one finding. `via` says why: `contact` counts only while the person is still
-- one of the project's contacts, `added` (somebody on the list added them) until they are taken off.
--
-- A deleted project takes its rows, a deleted finding its people and a deleted person their places on a list
-- (`cascade`); a deleted person or work item leaves the finding (`set null`). Tenant convention: org_id, row-level
-- security enabled and forced, the org_isolation, platform_roles and backup_read policies. Expand only: three new
-- tables that nothing before this release reads.
create table spec_security_contacts (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, project_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index spec_security_contacts_user_idx on spec_security_contacts (user_id);
create index spec_security_contacts_added_by_idx on spec_security_contacts (added_by) where added_by is not null;
alter table spec_security_contacts enable row level security;
alter table spec_security_contacts force row level security;
create policy org_isolation on spec_security_contacts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_security_contacts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_security_contacts as permissive for select to nexgile_backup using (true);

create table restricted_findings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  description text not null check (char_length(description) between 1 and 8000),
  kind text not null check (kind in ('access_check', 'authentication', 'injection', 'cross_site', 'input_check', 'secret_in_code', 'data_exposure', 'file_access', 'cryptography', 'other')),
  severity text not null check (severity in ('critical', 'high', 'medium', 'low')),
  state text not null default 'open' check (state in ('open', 'fixed', 'dismissed')),
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) between 1 and 20),
  reported_by uuid references users(id) on delete set null,
  source_ref text check (char_length(source_ref) <= 200),
  report_count int not null default 1 check (report_count >= 1),
  last_reported_at timestamptz not null,
  work_item_id uuid references work_items(id) on delete set null,
  version int not null default 1 check (version >= 1),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index restricted_findings_project_idx on restricted_findings (org_id, project_id, created_at desc, id desc);
create index restricted_findings_work_item_idx on restricted_findings (work_item_id) where work_item_id is not null;
create index restricted_findings_reported_by_idx on restricted_findings (reported_by) where reported_by is not null;
alter table restricted_findings enable row level security;
alter table restricted_findings force row level security;
create policy org_isolation on restricted_findings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on restricted_findings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on restricted_findings as permissive for select to nexgile_backup using (true);

create table restricted_finding_people (
  org_id uuid not null,
  finding_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  via text not null check (via in ('contact', 'added')),
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  primary key (org_id, finding_id, user_id),
  foreign key (org_id, finding_id) references restricted_findings (org_id, id) on delete cascade
);
create index restricted_finding_people_user_idx on restricted_finding_people (user_id);
create index restricted_finding_people_added_by_idx on restricted_finding_people (added_by) where added_by is not null;
alter table restricted_finding_people enable row level security;
alter table restricted_finding_people force row level security;
create policy org_isolation on restricted_finding_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on restricted_finding_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on restricted_finding_people as permissive for select to nexgile_backup using (true);
