-- migrate: no-transaction
-- SPC-11: indexes of the work item views' filters and sorts on SPC-10's existing `work_items`, built concurrently and
-- dropped first, because a failed build leaves an invalid index and the file runs again from the top. Each ends with
-- the item's number, the list's last sort key.
-- - priority, phase and due date: the filters and sorts of the table, board and roadmap;
-- - the last change, newest first (`sort=-updated_at`, `updatedSince`);
-- - the manual order of the board (`sort=order`; keys compare byte by byte, as `keyBetween` makes them).
drop index concurrently if exists work_items_project_priority_idx;
create index concurrently work_items_project_priority_idx on work_items (org_id, project_id, priority, number);
drop index concurrently if exists work_items_project_phase_idx;
create index concurrently work_items_project_phase_idx on work_items (org_id, project_id, phase_id, number);
drop index concurrently if exists work_items_project_due_idx;
create index concurrently work_items_project_due_idx on work_items (org_id, project_id, due_date, number);
drop index concurrently if exists work_items_project_updated_idx;
create index concurrently work_items_project_updated_idx on work_items (org_id, project_id, updated_at desc, number);
drop index concurrently if exists work_items_project_order_idx;
create index concurrently work_items_project_order_idx on work_items (org_id, project_id, (order_key collate "C"), number);
