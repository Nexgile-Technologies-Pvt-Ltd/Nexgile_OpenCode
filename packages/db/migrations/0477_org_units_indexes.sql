-- migrate: no-transaction
-- ORG-3 (#2055): what belongs to a unit (0476_org_units.sql).
drop index concurrently if exists studio_projects_unit_idx;
create index concurrently studio_projects_unit_idx on studio_projects (org_id, unit_id) where unit_id is not null;
drop index concurrently if exists studio_runtimes_unit_idx;
create index concurrently studio_runtimes_unit_idx on studio_runtimes (org_id, unit_id) where unit_id is not null;
drop index concurrently if exists studio_texts_unit_idx;
create index concurrently studio_texts_unit_idx on studio_texts (org_id, unit_id) where unit_id is not null;
drop index concurrently if exists studio_store_entries_unit_idx;
create index concurrently studio_store_entries_unit_idx on studio_store_entries (org_id, unit_id) where unit_id is not null;
