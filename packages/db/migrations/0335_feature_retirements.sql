-- IMP-11 (#1034): retiring a feature (apps/platform-api/src/specs/retirement, docs/specs/features.md).
--
-- spec_documents.retired_at: the feature is retired since then. Its text can be read and no longer changed (`lock` is `approved`),
-- and it is left out of what the product does today: the tree, the limit of features, the agent's picture, rules, checks and exports.
--
-- feature_retirements: a plan for each time somebody wanted to retire a feature; the ones that are over stay as its history. state:
-- `waiting` for its approver, `approved` (the day has not come), `retired`, or over: `refused`, `withdrawn`, `brought_back`. spec_id:
-- the spec that holds the work and the impact report. parts: the work item that was made for each part, {part: id}, without a key to
-- it. decided_for: the approver somebody stood in for.
--
-- feature_retirement_work: what a person decided about an open spec or work item of the feature.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- indexes starting with org_id. area_limit (SGN-7): nobody with a role on a part of the project only reads them. Expand only.
alter table spec_documents add column retired_at timestamptz;

create table feature_retirements (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  document_id uuid not null,
  version integer not null default 1 check (version >= 1),
  state text not null check (state in ('waiting', 'approved', 'retired', 'refused', 'withdrawn', 'brought_back')),
  reason text not null check (char_length(reason) between 1 and 1000),
  retire_on date not null,
  replaced_by uuid,
  touched text not null check (char_length(touched) between 1 and 2000),
  told text not null check (char_length(told) between 1 and 2000),
  approver_id uuid references users (id) on delete set null,
  spec_id uuid,
  parts jsonb not null default '{}' check (jsonb_typeof(parts) = 'object'),
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz not null,
  decided_by uuid references users (id) on delete set null,
  decided_for uuid references users (id) on delete set null,
  decided_at timestamptz,
  decision_note text check (char_length(decision_note) between 1 and 1000),
  retired_at timestamptz,
  back_by uuid references users (id) on delete set null,
  back_at timestamptz,
  back_reason text check (char_length(back_reason) between 1 and 1000),
  updated_at timestamptz not null,
  check (state not in ('approved', 'retired', 'refused', 'brought_back') or decided_at is not null),
  check ((state in ('retired', 'brought_back')) = (retired_at is not null)),
  check ((state = 'brought_back') = (back_at is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, replaced_by) references spec_documents (org_id, id) on delete set null (replaced_by),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id)
);
create unique index feature_retirements_current_idx on feature_retirements (org_id, document_id) where state in ('waiting', 'approved', 'retired');
create index feature_retirements_document_idx on feature_retirements (org_id, document_id, asked_at desc);
create index feature_retirements_project_idx on feature_retirements (org_id, project_id);
create index feature_retirements_due_idx on feature_retirements (org_id, retire_on, id) where state = 'approved';
create index feature_retirements_replaced_by_idx on feature_retirements (org_id, replaced_by) where replaced_by is not null;
create index feature_retirements_spec_idx on feature_retirements (org_id, spec_id) where spec_id is not null;
create index feature_retirements_approver_idx on feature_retirements (approver_id) where approver_id is not null;
create index feature_retirements_asked_by_idx on feature_retirements (asked_by) where asked_by is not null;
create index feature_retirements_decided_by_idx on feature_retirements (decided_by) where decided_by is not null;
create index feature_retirements_decided_for_idx on feature_retirements (decided_for) where decided_for is not null;
create index feature_retirements_back_by_idx on feature_retirements (back_by) where back_by is not null;
alter table feature_retirements enable row level security;
alter table feature_retirements force row level security;
create policy org_isolation on feature_retirements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_retirements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_retirements as permissive for select to nexgile_backup using (true);
create policy area_limit on feature_retirements as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table feature_retirement_work (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  retirement_id uuid not null,
  spec_id uuid,
  work_item_id uuid,
  decision text not null check (decision in ('goes_on', 'stops')),
  note text check (char_length(note) between 1 and 1000),
  decided_by uuid references users (id) on delete set null,
  decided_at timestamptz not null,
  check ((spec_id is null) <> (work_item_id is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, retirement_id) references feature_retirements (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade
);
create unique index feature_retirement_work_spec_idx on feature_retirement_work (org_id, retirement_id, spec_id) where spec_id is not null;
create unique index feature_retirement_work_item_idx on feature_retirement_work (org_id, retirement_id, work_item_id) where work_item_id is not null;
create index feature_retirement_work_project_idx on feature_retirement_work (org_id, project_id);
create index feature_retirement_work_of_spec_idx on feature_retirement_work (org_id, spec_id) where spec_id is not null;
create index feature_retirement_work_of_item_idx on feature_retirement_work (org_id, work_item_id) where work_item_id is not null;
create index feature_retirement_work_decided_by_idx on feature_retirement_work (decided_by) where decided_by is not null;
alter table feature_retirement_work enable row level security;
alter table feature_retirement_work force row level security;
create policy org_isolation on feature_retirement_work
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feature_retirement_work as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feature_retirement_work as permissive for select to nexgile_backup using (true);
create policy area_limit on feature_retirement_work as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
