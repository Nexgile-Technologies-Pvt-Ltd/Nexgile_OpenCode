-- migrate: no-transaction
-- QAL (#1865): the older lines about something that is deleted for good have its name too: the page looks for the line that kept it. Without an index
-- that reads every line of the project, and there are few that hold a name.
drop index concurrently if exists spec_activity_object_name_idx;
create index concurrently spec_activity_object_name_idx on spec_activity (org_id, project_id, object_id) where object_name is not null;
