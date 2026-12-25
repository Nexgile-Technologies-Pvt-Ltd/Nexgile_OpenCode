-- 0012_run_search: finding a run by the key of its case or by a receipt (CNS-3, #1433).

-- The key in small letters, in an order in which "begins with" can use the index. `^@` and `=` keep what they compare to
-- themselves (leakproof), so they work together with the row-level security of the table.
alter table cases add column search_key text collate "C" generated always as (lower(key)) stored;
create index cases_search_idx on cases (area_id, search_key);

-- What a business system gave back for an action: a number that a customer or an accountant has in hand.
create index action_attempts_receipt_idx on action_attempts (area_id, receipt) where receipt is not null;

-- The runs that a run started.
create index runs_parent_idx on runs (area_id, parent_run_id) where parent_run_id is not null;
