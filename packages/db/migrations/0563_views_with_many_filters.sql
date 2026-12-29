-- QAL (#1865): a view of the work items with many filters or folded groups can be saved (docs/specs/work-items.md).
--
-- spec_saved_views.query and .layout hold what WorkItemViewQuery and ViewLayout take: up to 50 values for each filter, and up to 50 folded groups by
-- name. All of them together, or the names in Japanese or with emoji, need more than 16 KB: then the check refused the row, and saving the view ended
-- in an error. With the longest names and every filter filled in it is under 64 KB.
--
-- Only wider: the release before this one writes at most what the old checks let through.
alter table spec_saved_views drop constraint spec_saved_views_query_check;
alter table spec_saved_views add constraint spec_saved_views_query_check check (jsonb_typeof(query) = 'object' and pg_column_size(query) <= 65536) not valid;
alter table spec_saved_views drop constraint spec_saved_views_layout_check;
alter table spec_saved_views add constraint spec_saved_views_layout_check check (jsonb_typeof(layout) = 'object' and pg_column_size(layout) <= 65536) not valid;
alter table spec_saved_views validate constraint spec_saved_views_query_check;
alter table spec_saved_views validate constraint spec_saved_views_layout_check;
