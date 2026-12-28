-- FLW-6 (#2067, docs/agents/scores.md): is a score of a step `classify` worth what it says? People mark cases with the class that is right, a
-- connected Runtime says how sure its model is of each one, and from both comes a curve that stands in the package.
--
-- studio_class_cases: a case of one step of a project. What the step looks at is `content_encrypted`, and its first words for the list are
-- `about_encrypted`, both with the organisation's key: a letter may be about a person. `class`: the one that is right, as the package names it;
-- null as long as nobody has said it. `bytes`: how large the content is.
--
-- studio_class_measurements: a connected Runtime looked at the marked cases. It is an order for the Runtime (studio_runtime_orders) and has the
-- same id. The order goes after 30 days, and the numbers stay. `classes_digest`: the question, the classes and the model that were measured
-- (`digestOfClasses` of @nexgile/agent-spec/scores); with others the scores say nothing. `results`: by the id of the case the class and the score, or
-- null without a result. The reasons can quote a case, so they are encrypted. `state` is null as long as the order is open.
--
-- studio_runtime_orders.kind: one more kind of order, `classify`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and project_access
-- policies, keys and indexes starting with org_id. Expand only: two new tables, and a check that takes one word more.
create table studio_class_cases (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  workflow text not null check (length(workflow) between 1 and 100),
  step text not null check (length(step) between 1 and 100),
  about_encrypted bytea not null check (octet_length(about_encrypted) <= 16384),
  content_encrypted bytea not null check (octet_length(content_encrypted) <= 2097152),
  bytes integer not null check (bytes >= 0),
  class text check (length(class) between 1 and 100),
  marked_by uuid references users(id) on delete set null,
  marked_at timestamptz,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  check ((class is null) = (marked_at is null)),
  check (class is not null or marked_by is null),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_class_cases_step on studio_class_cases (org_id, project_id, workflow, step, id);
create index studio_class_cases_marked_by on studio_class_cases (marked_by) where marked_by is not null;
create index studio_class_cases_added_by on studio_class_cases (added_by) where added_by is not null;
alter table studio_class_cases enable row level security;
alter table studio_class_cases force row level security;
create policy org_isolation on studio_class_cases
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_class_cases as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_class_cases as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_class_cases as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_class_cases as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

create table studio_class_measurements (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  project_id uuid not null,
  workflow text not null check (length(workflow) between 1 and 100),
  step text not null check (length(step) between 1 and 100),
  classes_digest text not null check (classes_digest ~ '^sha256:[0-9a-f]{64}$'),
  runtime text not null check (length(runtime) between 1 and 100),
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  cases integer not null check (cases >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  state text check (state in ('done', 'failed', 'stopped')),
  message text check (length(message) <= 2000),
  ended_at timestamptz,
  model text check (length(model) <= 2048),
  cost_usd numeric check (cost_usd >= 0),
  results jsonb check (jsonb_typeof(results) = 'object' and octet_length(results::text) <= 1048576),
  reasons_encrypted bytea check (octet_length(reasons_encrypted) <= 4194304),
  primary key (org_id, id),
  check ((state is null) = (ended_at is null)),
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete cascade
);
create index studio_class_measurements_step on studio_class_measurements (org_id, project_id, workflow, step, id desc);
create index studio_class_measurements_created_by on studio_class_measurements (created_by) where created_by is not null;
alter table studio_class_measurements enable row level security;
alter table studio_class_measurements force row level security;
create policy org_isolation on studio_class_measurements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_class_measurements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_class_measurements as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_class_measurements as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy project_access on studio_class_measurements as restrictive for select to nexgile_app
  using ((select public.studio_projects_open()) or project_id not in (select public.studio_projects_shut()));

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge', 'tables', 'simulate', 'text', 'classify')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
