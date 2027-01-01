-- migrate: no-transaction
-- ONE-5 (#2445): which things of the company map are to be counted by their fields now (0825_company_map_field_counts.sql). The clock asks it each minute, for all organisations at once.
-- A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists company_map_key_counts_fields_due_idx;
create index concurrently company_map_key_counts_fields_due_idx on company_map_key_counts (fields_next_at) where fields_next_at is not null;
