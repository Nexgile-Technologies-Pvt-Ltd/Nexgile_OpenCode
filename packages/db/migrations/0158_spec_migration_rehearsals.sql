-- RPL-2: the rehearsals of a spec that moves data from an old system to a new one
-- (apps/platform-api/src/specs/rehearsals.ts, docs/specs/data-migration.md). A rehearsal holds counts and sums only,
-- never a record of the data that moves: the day it ran, how many records it moved, how long it took, two values for
-- each check (`checks`: `[{ name, old, new }]`, the values as decimal text, never a float) and how many records each
-- cleaning rule rejected (`rejected`: `[{ rule, count }]`, `rule` the acceptance criterion's id). The names of checks
-- are those of the requirements document; whether a check held is worked out when a rehearsal is read, against the
-- document as it is then.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Rows go with their spec and their project; the person who entered one is set
-- to null when their account goes (OPS-07). Expand only.

create table spec_migration_rehearsals (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  spec_id uuid not null,
  held_on date not null,
  records bigint not null check (records between 0 and 1000000000000),
  duration_seconds integer not null check (duration_seconds between 0 and 31622400),
  checks jsonb not null check (jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) <= 500 and octet_length(checks::text) <= 1048576),
  rejected jsonb not null default '[]'::jsonb check (jsonb_typeof(rejected) = 'array' and jsonb_array_length(rejected) <= 500 and octet_length(rejected::text) <= 262144),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A spec's rehearsals, newest first (the list, and the latest one, which an approval is judged by).
create index spec_migration_rehearsals_spec_idx on spec_migration_rehearsals (org_id, spec_id, held_on desc, created_at desc, id desc);
-- What goes with a project.
create index spec_migration_rehearsals_project_idx on spec_migration_rehearsals (org_id, project_id);
alter table spec_migration_rehearsals enable row level security;
alter table spec_migration_rehearsals force row level security;
create policy org_isolation on spec_migration_rehearsals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_migration_rehearsals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on spec_migration_rehearsals as permissive for select to nexgile_backup using (true);
