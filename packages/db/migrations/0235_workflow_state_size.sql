-- RPO-5.2 (#976): a Reverse engineering run over a product of many repositories keeps more in its state: an area for each
-- repository, the features of all of them, and the links between them. Its state may take 48 KB as JSON, 16 KB before
-- (`WORKFLOW_STATE_LIMITS.bytes` of `@nexgile/platform-client`, checked before a save). The check here is on the text that
-- `jsonb` writes, which has a space after each colon and each comma, so it takes twice as much: with the same number, a
-- state just under the limit was refused by the table.
--
-- Expand only: the check widens; a release before this one saves at most 16 KB. The table has a few rows a project, so the
-- scan of `validate` is short.
alter table spec_workflow_runs drop constraint spec_workflow_runs_state_check;
alter table spec_workflow_runs add constraint spec_workflow_runs_state_check check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 98304) not valid;
alter table spec_workflow_runs validate constraint spec_workflow_runs_state_check;
