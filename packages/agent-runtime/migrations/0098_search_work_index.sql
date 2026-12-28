-- migrate: no-transaction
-- 0098_search_work_index: the next document of a shelf that needs vectors (KBS-2, #1995). A small shelf does not wait behind a very large one.
drop index concurrently if exists search_work_line_idx;
create index concurrently search_work_line_idx on search_work (area_id, shelf_id, model, gave_up, since, document_id);
-- it answers for both of these too. Beside them PostgreSQL would go through all documents that wait, and sort them, for each one that it takes
drop index concurrently if exists search_work_next_idx;
drop index concurrently if exists search_work_shelf_idx;
