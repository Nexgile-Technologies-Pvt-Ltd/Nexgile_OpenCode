-- migrate: no-transaction
-- CTL-1 (#2381): the workspaces that were told that a budget is at its end (0645), for whoever changes one.
drop index concurrently if exists spend_purses_ended_idx;
create index concurrently spend_purses_ended_idx on spend_purses (org_id, workspace_id) where ended_at is not null and workspace_id is not null;
