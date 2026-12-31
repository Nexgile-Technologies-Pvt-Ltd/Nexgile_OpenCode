-- migrate: no-transaction
-- BLD-8 (#2207): the branches of a project (0578_studio_branches.sql), each with a name of its own there, also without regard to capital letters: two hosts and two systems of files cannot tell them apart.
drop index concurrently if exists studio_projects_branch_name_idx;
create unique index concurrently studio_projects_branch_name_idx on studio_projects (org_id, branch_of, lower(branch_name)) where branch_of is not null and deleted_at is null;
drop index concurrently if exists studio_projects_branch_of_idx;
create index concurrently studio_projects_branch_of_idx on studio_projects (org_id, branch_of) where branch_of is not null;
