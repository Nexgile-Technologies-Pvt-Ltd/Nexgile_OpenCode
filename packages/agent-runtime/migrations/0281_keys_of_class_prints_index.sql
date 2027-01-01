-- migrate: no-transaction
-- 0281_keys_of_class_prints_index: finds the texts with a class that are known again only with one key, for `class_prints.key_id` of 0280 (#2215)
drop index concurrently if exists class_prints_key_idx;
create index concurrently class_prints_key_idx on class_prints (area_id, key_id, source_id) where key_id is not null;
