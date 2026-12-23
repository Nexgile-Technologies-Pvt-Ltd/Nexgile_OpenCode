-- RPL-3 (#1039): the transition steps of a parity plan (apps/platform-api/src/specs/parity/transition,
-- docs/specs/transition.md): while an old and a new system run side by side, where people use each feature and which
-- system owns each kind of record.
--
-- parity_steps: the steps of a plan in their order (position), each with a planned and a real date, what must hold before
-- it (entry) and after it (exit), and how to go back (way_back; empty: nobody wrote one, which the page says). features
-- and records hold only what changes with the step, by the id of the parity item ({"use", "groups"}) and of the kind of
-- record ({"owner", "share", "delay", "conflict"}); the rest is as in the step before. spec_id: the spec made from the
-- step's rules for copying.
--
-- parity_records: the kinds of record of a plan ("Address", "Order"), with the ids of the old features that change them.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Both go with the plan. Expand only.
create table parity_steps (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  position integer not null check (position >= 0),
  name text not null check (char_length(name) between 1 and 200),
  planned_on date,
  done_on date,
  entry text check (char_length(entry) between 1 and 2000),
  exit text check (char_length(exit) between 1 and 2000),
  way_back text check (char_length(way_back) between 1 and 2000),
  features jsonb not null default '{}'::jsonb check (jsonb_typeof(features) = 'object' and octet_length(features::text) <= 8388608),
  records jsonb not null default '{}'::jsonb check (jsonb_typeof(records) = 'object' and octet_length(records::text) <= 1048576),
  spec_id uuid,
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id)
);
create index parity_steps_plan_idx on parity_steps (org_id, plan_id, position, id);
create index parity_steps_project_idx on parity_steps (org_id, project_id);
create index parity_steps_spec_idx on parity_steps (org_id, spec_id) where spec_id is not null;
create index parity_steps_created_by_idx on parity_steps (created_by) where created_by is not null;
alter table parity_steps enable row level security;
alter table parity_steps force row level security;
create policy org_isolation on parity_steps
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_steps as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_steps as permissive for select to nexgile_backup using (true);

create table parity_records (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  plan_id uuid not null,
  position integer not null check (position >= 0),
  name text not null check (char_length(name) between 1 and 200),
  features uuid[] not null default '{}' check (cardinality(features) <= 500),
  version integer not null default 1 check (version >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, plan_id) references parity_plans (org_id, id) on delete cascade
);
create index parity_records_plan_idx on parity_records (org_id, plan_id, position, id);
create unique index parity_records_name_key on parity_records (org_id, plan_id, name);
create index parity_records_project_idx on parity_records (org_id, project_id);
create index parity_records_created_by_idx on parity_records (created_by) where created_by is not null;
alter table parity_records enable row level security;
alter table parity_records force row level security;
create policy org_isolation on parity_records
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on parity_records as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on parity_records as permissive for select to nexgile_backup using (true);
