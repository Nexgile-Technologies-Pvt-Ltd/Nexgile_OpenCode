-- SCP-1.2: the requirements that answer a demand (apps/platform-api/src/specs/demands/, docs/specs/demands.md).
--
-- demand_requirements: one place of a spec, a bug report or a feature document that answers a demand of a project.
-- status `proposed` waits for a person (the agent named it, with its reason), `accepted` counts, `declined` is kept so
-- that it is not proposed again. anchor and anchor_text name the place as in requirement_sources (migration 0151): a
-- criterion's or requirement's ID as the document writes it, else `#` and the heading's slug, and its words when they
-- were last read. A link follows its words when the text is renumbered or moved, in the transaction that stores the
-- document's new Markdown; anchor_gone_at is set while the place is not there, or its document is deleted.
--
-- demand_answers.reopened_from: the state a demand had when a requirement it rests on went, so that it comes back with
-- the requirement (an undo, a cut and paste). Null once somebody answers, or once the demand itself changed.
--
-- People: created_by and decided_by become null when the person is deleted. Tenant convention: org_id, row-level
-- security enabled and forced, the org_isolation, platform_roles and backup_read policies, indexes starting with
-- org_id. Rows go with their organisation, project, demand and document. Expand only.
create table demand_requirements (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  demand_id uuid not null,
  document_id uuid not null,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null default '' check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  status text not null check (status in ('proposed', 'accepted', 'declined')),
  reason text not null default '' check (char_length(reason) <= 500),
  source text not null check (source in ('agent', 'person')),
  created_by uuid references users(id) on delete set null,
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, demand_id) references demands (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index demand_requirements_demand_idx on demand_requirements (org_id, demand_id, project_id);
create index demand_requirements_document_idx on demand_requirements (org_id, document_id);
create index demand_requirements_project_idx on demand_requirements (org_id, project_id);

alter table demand_answers add column reopened_from text check (reopened_from in ('met', 'partly_met'));

alter table demand_requirements enable row level security;
alter table demand_requirements force row level security;
create policy org_isolation on demand_requirements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_requirements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_requirements as permissive for select to nexgile_backup using (true);
