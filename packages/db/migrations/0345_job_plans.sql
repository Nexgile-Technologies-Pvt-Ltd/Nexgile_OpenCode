-- 0345_job_plans: DBR-6 (#1017), the plan of a night batch as a configuration table
-- (apps/platform-api/src/specs/config-tables/jobs.ts, docs/specs/batch-jobs.md).
--
-- config_tables.kind: `jobs` is such a plan, whose columns are those of JOB_COLUMNS (packages/spec-model/src/job-plan.ts),
--   with a row for each job. document_id: the map that was written of it, a system design document; null once it is deleted.
--
-- requirement_source_config_rows.value and now_value: a job may wait for hundreds of others, so a cell of a plan holds up to
--   10,000 characters. It was 2,000.
--
-- Expand only: a new column, and three checks that allow more than before.
alter table config_tables drop constraint config_tables_kind_check;
alter table config_tables add constraint config_tables_kind_check check (kind in ('settings', 'flags', 'jobs')) not valid;
alter table config_tables validate constraint config_tables_kind_check;

alter table config_tables add column document_id uuid;
alter table config_tables add constraint config_tables_document_fkey foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id) not valid;
alter table config_tables validate constraint config_tables_document_fkey;

alter table requirement_source_config_rows drop constraint requirement_source_config_rows_value_check;
alter table requirement_source_config_rows add constraint requirement_source_config_rows_value_check check (char_length(value) <= 10000) not valid;
alter table requirement_source_config_rows validate constraint requirement_source_config_rows_value_check;
alter table requirement_source_config_rows drop constraint requirement_source_config_rows_now_value_check;
alter table requirement_source_config_rows add constraint requirement_source_config_rows_now_value_check check (char_length(now_value) <= 10000) not valid;
alter table requirement_source_config_rows validate constraint requirement_source_config_rows_now_value_check;
