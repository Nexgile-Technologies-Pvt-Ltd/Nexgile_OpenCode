-- migrate: no-transaction
-- PRQ-4 (#2318): whose agent opened a pull request: the thread or the run of a work item that has it as its own is found here for each line of the list.
-- An index that failed leaves one that is not valid, so it goes first.
drop index concurrently if exists cowork_threads_pull_request_idx;
create index concurrently cowork_threads_pull_request_idx on cowork_threads (org_id, repository_id, pr_number) where pr_number is not null;
drop index concurrently if exists work_item_runs_pull_request_idx;
create index concurrently work_item_runs_pull_request_idx on work_item_runs (org_id, pr_url) where pr_url is not null;
