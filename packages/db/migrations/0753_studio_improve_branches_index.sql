-- migrate: no-transaction
-- END-2 (#2212): what was taken over into another branch and has not come in yet, asked at each version of the project. A build that failed leaves an index
-- that is not valid, so it goes first.
drop index concurrently if exists studio_improve_decisions_branch_idx;
create index concurrently studio_improve_decisions_branch_idx on studio_improve_decisions (org_id, project_id) where branch_id is not null and arrived_version is null;
