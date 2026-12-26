-- TST-4.2 (#1120): a run of the test agent says when a limit of the organisation's plan kept its workspace from starting
-- (apps/platform-api/src/testing/agent-run.ts, docs/specs/tests.md): `running_limit`, `runner_time_limit`, `plan_limit`,
-- as an agent job does. Expand only: the older codes stay.

alter table test_agent_runs drop constraint test_agent_runs_error_code_check;
alter table test_agent_runs add constraint test_agent_runs_error_code_check check (error_code in ('stopped', 'feature_disabled', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready', 'not_allowed',
  'runner_unavailable', 'lost', 'turn_failed', 'production_environment', 'running_limit', 'runner_time_limit', 'plan_limit')) not valid;
alter table test_agent_runs validate constraint test_agent_runs_error_code_check;
