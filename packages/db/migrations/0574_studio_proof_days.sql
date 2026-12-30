-- GRD-1 (#2179): what connected Runtimes tell for the rules of a standard, SOC 2, ISO 27001 and PCI DSS (docs/agents/rules-for-laws.md).
--
-- studio_runtime_areas.facts: how the settings, the people and the keys of the area stand now, one number for each, with the last change of it. Null: the
-- Runtime told nothing, because no version with such a rule holds there, because it is older than that, or because its settings keep it back.
-- studio_runtime_areas.known_since: since when Studio hears of the area without a break. A report asks for no day before it.
--
-- studio_proof_days: of each day of an area how many events its record holds of each kind that proves a rule, how many of them were an exception,
-- and the least and the most that each number was on that day. counts null: not counted yet. facts null: no program looked on that day.
-- is_whole: counted after the day was over. The day is one in the time zone of the area. Kept for 800 days (studio.runtimes.watch).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read, guest_limit and unit_access
-- policies. Expand only: one new table, and columns that are null or have a constant default.
alter table studio_runtime_areas
  add column facts jsonb check (jsonb_typeof(facts) = 'array'),
  add column known_since timestamptz not null default now();

create table studio_proof_days (
  org_id uuid not null,
  runtime_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  day date not null,
  counts jsonb check (jsonb_typeof(counts) = 'object'),
  facts jsonb check (jsonb_typeof(facts) = 'object'),
  is_whole boolean not null,
  told_at timestamptz not null,
  primary key (org_id, runtime_id, area, day),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete cascade
);
create index studio_proof_days_day on studio_proof_days (day);
alter table studio_proof_days enable row level security;
alter table studio_proof_days force row level security;
create policy org_isolation on studio_proof_days
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_proof_days as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_proof_days as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_proof_days as restrictive for select to nexgile_app using ((select public.guest_open()));
create policy unit_access on studio_proof_days as restrictive for select to nexgile_app
  using ((select public.org_units_open()) or exists (select 1 from public.studio_runtimes parent where parent.org_id = studio_proof_days.org_id and parent.id = studio_proof_days.runtime_id));
