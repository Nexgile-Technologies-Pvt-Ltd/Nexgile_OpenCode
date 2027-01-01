-- CMP-7 (#2439): the versions of the company map, who uses an entry, and the way back (apps/platform-api/src/company-map/versions, docs/cloud/company-map-versions.md).
--
-- company_map_uses: one entry that one place of the product uses. part: the kind of the place, one of COMPANY_MAP_USE_PARTS (packages/platform-client); target_id: its id there. The code
--   checks both, so that a new part needs no migration. version_at: the moment of the version with which the place works, or null: always with the one that counts. used_at: when that was
--   said last. What the place is called, and who may see it, is asked of its part each time, so a place that is gone is in no list, whatever stands here.
--
-- company_map_texts.meaning: a digest of the text without what only people read (its name, its description, who is responsible, where it comes from). Two texts with the same one give the same
--   numbers. Null for a text from before: then its digest counts, which is the careful side.
--
-- company_map_decisions.decision: `back`, for what counts again because somebody went back to an earlier version.
--
-- data_schedule_runs.map_version_at: with which version of the map the answer of this time was worked out. Null: without the map.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- Expand only: a new table, new columns without a value, and a wider check, which the release before this one does not know.
create table company_map_uses (
  org_id uuid not null references organizations (id) on delete cascade,
  part text not null check (part ~ '^[a-z_]{1,20}$'),
  target_id text not null check (char_length(target_id) between 1 and 200),
  kind text not null check (kind ~ '^[a-z]{1,20}$'),
  entry_id text collate "C" not null check (char_length(entry_id) between 1 and 64),
  version_at timestamptz,
  used_at timestamptz not null,
  primary key (org_id, part, target_id, kind, entry_id)
);
create index company_map_uses_entry_idx on company_map_uses (org_id, kind, entry_id);

alter table company_map_uses enable row level security;
alter table company_map_uses force row level security;
create policy org_isolation on company_map_uses using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_uses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_uses as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_uses as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_map_texts add column meaning text check (meaning ~ '^sha256:[0-9a-f]{64}$');

alter table data_schedule_runs add column map_version_at timestamptz;

alter table company_map_decisions drop constraint company_map_decisions_decision_check;
alter table company_map_decisions add constraint company_map_decisions_decision_check
  check (decision in ('write', 'approve', 'reject', 'change', 'give', 'area', 'take', 'turn_down', 'stop', 'outdated', 'take_out', 'bring_back', 'back')) not valid;
alter table company_map_decisions validate constraint company_map_decisions_decision_check;
