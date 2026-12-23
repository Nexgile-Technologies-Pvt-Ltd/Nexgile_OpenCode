-- migrate: no-transaction
-- SRC-15 (#918): the files with a label, for what a model may not get and for the numbers beside a label; and the files a person
-- gave one (for the foreign key to users). Built concurrently so that writes go on during the build, and dropped concurrently
-- first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_labelled;
create index concurrently knowledge_files_labelled on knowledge_files (org_id, project_id) where label_id is not null or source_label_ids <> '{}' or inner_label_ids <> '{}';
drop index concurrently if exists knowledge_files_label_set_by;
create index concurrently knowledge_files_label_set_by on knowledge_files (label_set_by) where label_set_by is not null;
