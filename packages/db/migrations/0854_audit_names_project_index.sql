-- migrate: no-transaction
-- QAL (#2522): the names that belong to a project of Specs, for the deletion of the project, which takes them along (0853_audit_names_of_specs.sql). Without a lock on the table, because every
-- deletion and every new name writes to it (docs/cloud/database.md, "Migrations").
--
-- Expand only: one index.
drop index concurrently if exists audit_names_spec_project_idx;
create index concurrently audit_names_spec_project_idx on audit_names (org_id, spec_project_id) where spec_project_id is not null;
