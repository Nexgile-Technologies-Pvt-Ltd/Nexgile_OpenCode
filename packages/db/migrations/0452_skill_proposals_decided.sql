-- LRN-5 (#1934): what became of a proposal of "Improve our skills" (apps/platform-api/src/specs/skill-learning/,
-- docs/specs/skills.md#deciding-about-a-proposal).
--
-- skill_proposals:
--   applying_at: somebody is accepting it at this moment; without an end after a minute the next one may (the server went down).
--   version_id: the version of the skill that holds its text with the change; before_version_id: the text as it was before.
--   made_skill_id, made_automation_id: what accepting it made, while that is there.
--   sent_at, sent_by: who told the person a new automation is for about it.
--   helped: `{ at, seen: { kind: [places, read] } }`, how often the same was seen again two weeks after it was accepted.
-- skill_proposal_recommendations: who thinks that it should be accepted, and may not accept it themselves.
-- skill_learning_runs.checks: `[{ no, proposal, since }]`, the accepted proposals whose help this run looks for.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and area_limit
-- policies, keys starting with org_id. Expand only: new columns that may be null or have a default, and a new table.
alter table skill_proposals
  add column applying_at timestamptz,
  add column version_id uuid references spec_document_versions (id) on delete set null,
  add column before_version_id uuid references spec_document_versions (id) on delete set null,
  add column made_skill_id uuid,
  add column made_automation_id uuid,
  add column sent_at timestamptz,
  add column sent_by uuid references users(id) on delete set null,
  add column helped jsonb check (helped is null or (jsonb_typeof(helped) = 'object' and octet_length(helped::text) <= 4096)),
  add constraint skill_proposals_made_skill_fkey foreign key (org_id, made_skill_id) references spec_documents (org_id, id) on delete set null (made_skill_id),
  add constraint skill_proposals_made_automation_fkey foreign key (org_id, made_automation_id) references automations (org_id, id) on delete set null (made_automation_id);
create index skill_proposals_version_idx on skill_proposals (version_id) where version_id is not null;
create index skill_proposals_before_version_idx on skill_proposals (before_version_id) where before_version_id is not null;
create index skill_proposals_made_skill_idx on skill_proposals (org_id, made_skill_id) where made_skill_id is not null;
create index skill_proposals_made_automation_idx on skill_proposals (org_id, made_automation_id) where made_automation_id is not null;
create index skill_proposals_sent_by_idx on skill_proposals (sent_by) where sent_by is not null;

alter table skill_learning_runs add column checks jsonb not null default '[]' check (jsonb_typeof(checks) = 'array' and octet_length(checks::text) <= 65536);

create table skill_proposal_recommendations (
  org_id uuid not null references organizations(id) on delete cascade,
  proposal_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  project_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (org_id, proposal_id, user_id),
  foreign key (org_id, proposal_id) references skill_proposals (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index skill_proposal_recommendations_user_idx on skill_proposal_recommendations (user_id);
create index skill_proposal_recommendations_project_idx on skill_proposal_recommendations (org_id, project_id);
alter table skill_proposal_recommendations enable row level security;
alter table skill_proposal_recommendations force row level security;
create policy org_isolation on skill_proposal_recommendations
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on skill_proposal_recommendations as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on skill_proposal_recommendations as permissive for select to nexgile_backup using (true);
create policy area_limit on skill_proposal_recommendations as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
