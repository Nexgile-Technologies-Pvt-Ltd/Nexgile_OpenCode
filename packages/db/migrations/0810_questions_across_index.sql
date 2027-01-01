-- migrate: no-transaction
-- ACR-3 (#2458): the questions of a part, and for the day on which a question over several sources goes with them. A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists data_questions_across_part_idx;
create index concurrently data_questions_across_part_idx on data_questions (org_id, across_id, part, asked_at) where across_id is not null;
