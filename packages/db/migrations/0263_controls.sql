-- SCP-7: the controls of a regulation, and what proves that a project meets them
-- (apps/platform-api/src/specs/controls/, docs/specs/controls.md).
--
-- A control is a demand of a list of the kind `regulation` (migration 0201). A list can belong to the organisation: it is
-- then in the organisation's knowledge project (`spec_projects.kind` `org_knowledge`), and demand_list_projects says
-- which projects use it, each with answers, requirements and proofs of its own.
--
-- demand_lists.source_url and source_on: where the official text of a public law is, and the date of the version meant.
-- demands.title: what the source calls the demand, beside its words (which can be a reference only, for a text that must
-- not be copied). demand_answers.state_by and state_at: who gave the demand its state, and when ("not relevant" needs a
-- person); recheck_at: the words changed after requirements or proofs were linked, so a person looks at them again.
--
-- control_proofs: a proof a person added: a link, a document of the project, or a file (`spec_attachments`, target
-- `control_proof`; it counts once its file is there and checked). It is good until the end of good_until (UTC).
--
-- The state of a control is worked out when it is read, never stored as an answer. control_states holds the state that
-- was last seen of each control in each project, only to know since when it is so and to tell its owner when it goes back
-- (is_changed: its words changed, and nobody looked at it since). control_follows: when the controls of a list were last
-- looked at for a project.
--
-- People: state_by, added_by, created_by and updated_by become null when the person is deleted. document_id is null when
-- the document is gone for good. Tenant convention: org_id, row-level security enabled and forced, the org_isolation,
-- platform_roles and backup_read policies, indexes starting with org_id. Rows go with their organisation, project, list
-- and demand. Expand only.
alter table demand_lists add column source_url text check (length(source_url) between 9 and 2048);
alter table demand_lists add column source_on date;
alter table demands add column title text check (length(title) between 1 and 300);
alter table demand_answers add column state_by uuid references users(id) on delete set null;
alter table demand_answers add column state_at timestamptz;
alter table demand_answers add column recheck_at timestamptz;

create table demand_list_projects (
  org_id uuid not null references organizations(id) on delete cascade,
  list_id uuid not null,
  project_id uuid not null,
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (org_id, list_id, project_id),
  foreign key (org_id, list_id) references demand_lists (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index demand_list_projects_project_idx on demand_list_projects (org_id, project_id);

create table control_proofs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  demand_id uuid not null,
  kind text not null check (kind in ('file', 'link', 'document')),
  title text not null check (length(title) between 1 and 200),
  url text check (length(url) between 9 and 2048),
  document_id uuid,
  good_until date not null,
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  check ((kind = 'link') = (url is not null)),
  check (kind = 'document' or document_id is null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, demand_id) references demands (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index control_proofs_demand_idx on control_proofs (org_id, demand_id, project_id);
create index control_proofs_project_idx on control_proofs (org_id, project_id);
create index control_proofs_document_idx on control_proofs (org_id, document_id) where document_id is not null;

create table control_states (
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  demand_id uuid not null,
  state text not null check (state in ('covered_proved', 'covered_no_proof', 'proof_too_old', 'not_covered', 'not_relevant')),
  is_changed boolean not null default false,
  since timestamptz not null,
  primary key (org_id, project_id, demand_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, demand_id) references demands (org_id, id) on delete cascade
);
create index control_states_demand_idx on control_states (org_id, demand_id);

create table control_follows (
  org_id uuid not null references organizations(id) on delete cascade,
  list_id uuid not null,
  project_id uuid not null,
  checked_at timestamptz not null,
  primary key (org_id, list_id, project_id),
  foreign key (org_id, list_id) references demand_lists (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index control_follows_project_idx on control_follows (org_id, project_id);

-- SPC-17's attachments take a proof as their target (the file of a proof; no document of its own, like a work item's).
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof'));
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof')) = (document_id is null));

alter table demand_list_projects enable row level security;
alter table demand_list_projects force row level security;
create policy org_isolation on demand_list_projects
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_list_projects as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_list_projects as permissive for select to nexgile_backup using (true);

alter table control_proofs enable row level security;
alter table control_proofs force row level security;
create policy org_isolation on control_proofs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on control_proofs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on control_proofs as permissive for select to nexgile_backup using (true);

alter table control_states enable row level security;
alter table control_states force row level security;
create policy org_isolation on control_states
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on control_states as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on control_states as permissive for select to nexgile_backup using (true);

alter table control_follows enable row level security;
alter table control_follows force row level security;
create policy org_isolation on control_follows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on control_follows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on control_follows as permissive for select to nexgile_backup using (true);
