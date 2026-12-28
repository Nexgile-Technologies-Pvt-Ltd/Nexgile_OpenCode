-- ORG-3 (#2055): what holds in a unit of an organisation and below it (0476_org_units.sql, apps/platform-api/src/studio/units/rules.ts, docs/agents/units.md).
--
-- org_unit_rules: each row is one set of rules of one place as somebody wrote it: a unit, or the whole organisation (`unit_id` null). The set with
-- the highest `number` holds, the others say what held before. `layer`: `given` is what those above say about the unit, `own` what the unit says
-- itself, so a unit cannot change what it was given. What a place does not say (null, an empty list) comes from above it alone.
--
-- models: names of models that agents may use. connections_only, connections_not: ready connections by their ids, the only ones, or all but these.
-- month_usd: what agents may cost in a month. approver_of_unit: a release is approved by somebody of this unit. content: kinds of data with which the content
-- checks do at least so much. Whether a set is stricter than what is above it is asked by the service, and joined anew each time it is used.
--
-- The rows of a unit go with it. Whoever sees the unit reads them, and everybody those of the whole organisation.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies. Expand only.
create table org_unit_rules (
  org_id uuid not null references organizations (id) on delete cascade,
  unit_id uuid,
  layer text not null check (layer in ('given', 'own')),
  number integer not null check (number >= 1),
  models text[] check (cardinality(models) between 1 and 200),
  connections_only text[] check (cardinality(connections_only) <= 500),
  connections_not text[] check (cardinality(connections_not) between 1 and 500),
  month_usd numeric(12, 2) check (month_usd >= 0),
  approver_of_unit boolean not null default false,
  content jsonb not null default '[]' check (jsonb_typeof(content) = 'array'),
  written_by uuid references users (id) on delete set null,
  written_at timestamptz not null default now(),
  check (unit_id is not null or (layer = 'own' and not approver_of_unit)),
  check (connections_only is null or connections_not is null),
  constraint org_unit_rules_once unique nulls not distinct (org_id, unit_id, layer, number),
  constraint org_unit_rules_unit_fkey foreign key (org_id, unit_id) references org_units (org_id, id) on delete cascade
);
create index org_unit_rules_written_by_idx on org_unit_rules (written_by) where written_by is not null;

alter table org_unit_rules enable row level security;
alter table org_unit_rules force row level security;
create policy org_isolation on org_unit_rules using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on org_unit_rules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on org_unit_rules as permissive for select to nexgile_backup using (true);
create policy guest_limit on org_unit_rules as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on org_unit_rules as restrictive for select to nexgile_app using (unit_id is null or (select public.org_units_open()) or unit_id not in (select public.org_units_shut()));
