-- migrate: no-transaction
-- DBR-6 (#1017): the plan that a map was written of, by its document (0345), for the foreign key. Built concurrently so that
-- writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file
-- runs again from the top.
drop index concurrently if exists config_tables_document_idx;
create index concurrently config_tables_document_idx on config_tables (org_id, document_id) where document_id is not null;
