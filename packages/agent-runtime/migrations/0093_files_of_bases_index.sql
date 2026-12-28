-- migrate: no-transaction
-- 0093_files_of_bases_index: the files of a knowledge base are found by their base (0092). Without it, only slower.
drop index concurrently if exists files_base_idx;
create index concurrently files_base_idx on files (area_id, base_id) where base_id is not null;
