-- migrate: no-transaction
-- 0190_runs_of_a_case: the runs of a case together, the newest first, for rows by conversation and by case and for a row that is opened in place
-- (SEE-2, #2195).
drop index concurrently if exists run_facts_case_idx;
create index concurrently run_facts_case_idx on run_facts (area_id, case_id, at desc, run_id desc);
