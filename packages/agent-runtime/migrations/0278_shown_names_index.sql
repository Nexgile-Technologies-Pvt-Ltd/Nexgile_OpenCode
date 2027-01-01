-- migrate: no-transaction
-- 0278_shown_names_index: finds who has the same name, for `shown_name` of 0277 (#2215)
drop index concurrently if exists people_called_idx;
create index concurrently people_called_idx on people (read_name(name)) where issuer not in ('nexgile', 'visitors');
