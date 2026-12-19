-- BRN-1.1 (#705): the progress of BRN-1's Reverse engineering is kept in GRN-1.1's spec_workflow_runs (migration 0120)
-- as the workflow `reverse_engineering`, beside Get started's `get_started`: its step, the mode (cooperative or
-- autonomous), the scope and the feature tree once confirmed, the product and steering documents written and how far
-- each feature got. The state's shape is checked by platform-api (`@nexgile/platform-client`'s
-- `ReverseEngineeringState`), at most 16 KB as before.
--
-- Expand only: the check widens; a release before this one writes only `get_started`. Added `not valid` and validated
-- after, so the table is not scanned under the stronger lock.
alter table spec_workflow_runs drop constraint spec_workflow_runs_workflow_check;
alter table spec_workflow_runs add constraint spec_workflow_runs_workflow_check check (workflow in ('get_started', 'reverse_engineering')) not valid;
alter table spec_workflow_runs validate constraint spec_workflow_runs_workflow_check;
