-- migrate: no-transaction
-- PAS-2 (#2269): the indexes of 0598: what was taken over from the past of a project (how many are folded away, and which), and the
-- foreign keys from what was read to what was made of it. Built concurrently so that writes go on, and dropped concurrently first,
-- because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists work_items_from_past_idx;
create index concurrently work_items_from_past_idx on work_items (org_id, project_id) where from_past;
drop index concurrently if exists past_work_items_work_item_idx;
create index concurrently past_work_items_work_item_idx on past_work_items (org_id, work_item_id) where work_item_id is not null;
drop index concurrently if exists past_work_phases_made_idx;
create index concurrently past_work_phases_made_idx on past_work_phases (org_id, made_phase_id) where made_phase_id is not null;
