-- migrate: no-transaction
-- CWK-6 (#1920): the run in the cloud of an automation's run: what a label started, and how many pull requests an automation opened.
drop index concurrently if exists work_item_runs_automation_run_idx;
create index concurrently work_item_runs_automation_run_idx on work_item_runs (org_id, automation_run_id) where automation_run_id is not null;
