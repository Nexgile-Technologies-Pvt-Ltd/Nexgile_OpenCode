-- PRV-2 (#2477): a new version of the company map, or a new model, is measured before it counts (apps/platform-api/src/company-map/quality/gate.ts, docs/cloud/company-map-quality.md).
--
-- company_map_gates: one row for an organisation whose map has questions with known answers.
--   state: `rest` (everything that there is counts), `waits` (something is new, and is measured soon or now), `worse` (it was measured, a question came out worse, and nobody has said yes).
--   counts_version: answers come out of this version of the map, though a newer one is there; 0: of none. Null: the newest one counts.
--   model: with which model questions to the map are asked when nobody chose another one. It is the one of the organisation that was measured last, so another one waits until it is measured.
--   person_id: in whose name and out of whose budget it is measured: who approved last.
--   since, touched_at: when the first and the last thing came that waits. measure_id: the measurement that decides.
--   not_measured, not_measured_at: why the last one counts without having been measured, and since when.
--   looked_at: when the program looked last whether the organisation has another model.
--
-- company_map_measured: again: a question that was right before and is not right now is asked once more (1), and when it is wrong again, once more with what counted before (2): what a model gets
--   wrong in the same way with the old map is not the fault of the new one. decided (3). is_worse: it is.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a new table that the release before this one does not know, and columns with a default.
create table company_map_gates (
  org_id uuid primary key references organizations (id) on delete cascade,
  state text not null default 'rest' check (state in ('rest', 'waits', 'worse')),
  counts_version integer check (counts_version >= 0),
  model text check (char_length(model) between 1 and 300),
  person_id uuid references users (id) on delete set null,
  measure_id uuid,
  since timestamptz,
  touched_at timestamptz,
  not_measured text check (char_length(not_measured) between 1 and 40),
  not_measured_at timestamptz,
  looked_at timestamptz not null default now(),
  foreign key (org_id, measure_id) references company_map_measures (org_id, id) on delete set null (measure_id),
  check (state <> 'rest' or (counts_version is null and since is null and touched_at is null)),
  check (state = 'rest' or (since is not null and touched_at is not null)),
  check ((not_measured is null) = (not_measured_at is null))
);
create index company_map_gates_waits_idx on company_map_gates (touched_at) where state = 'waits';
create index company_map_gates_looked_idx on company_map_gates (looked_at);
create index company_map_gates_person_idx on company_map_gates (person_id) where person_id is not null;

alter table company_map_measured add column again smallint not null default 0 check (again between 0 and 3), add column is_worse boolean not null default false;

alter table company_map_gates enable row level security;
alter table company_map_gates force row level security;
create policy org_isolation on company_map_gates using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_gates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_gates as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_gates as restrictive for select to nexgile_app using ((select public.guest_open()));
