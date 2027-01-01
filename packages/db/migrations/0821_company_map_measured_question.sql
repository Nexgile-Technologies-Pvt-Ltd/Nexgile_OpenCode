-- migrate: no-transaction
-- PRV-2 (#2477): a question of the company map that goes takes its measurements with it. The index of 0806 holds only the measured ones, so PostgreSQL read all rows of the organisation for each
-- question, which are many when an organisation goes. A build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists company_map_measured_of_question_idx;
create index concurrently company_map_measured_of_question_idx on company_map_measured (org_id, question_id);
