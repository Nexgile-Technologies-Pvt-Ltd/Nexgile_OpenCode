-- migrate: no-transaction
-- SGN-10 (#1084): the members whose access ends, for the job that ends it (and the foreign key to users); and whether somebody
-- did something in a project, for the names a guest of the project sees (`guest_project_people` of the migration before). Built
-- concurrently so that writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid
-- index and the file runs again from the top.
drop index concurrently if exists memberships_ends_idx;
create index concurrently memberships_ends_idx on memberships (ends_at) where ends_at is not null;
drop index concurrently if exists memberships_ends_set_by_idx;
create index concurrently memberships_ends_set_by_idx on memberships (ends_set_by) where ends_set_by is not null;
drop index concurrently if exists spec_activity_actor_idx;
create index concurrently spec_activity_actor_idx on spec_activity (org_id, project_id, actor_user_id) where actor_user_id is not null;
