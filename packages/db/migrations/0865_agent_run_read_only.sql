-- #2548: a run of the test agent says when it stopped because the system of its project was switched off (RPL-9), so that the project can only be read
-- (apps/platform-api/src/testing/agent-run.ts, docs/specs/close-old-system.md): `project_read_only`. Expand only: the older codes stay.

alter table test_agent_runs drop constraint test_agent_runs_error_code_check;
alter table test_agent_runs add constraint test_agent_runs_error_code_check check (error_code in ('stopped', 'feature_disabled', 'project_read_only', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready',
  'not_allowed', 'runner_unavailable', 'lost', 'turn_failed', 'production_environment', 'running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended')) not valid;
alter table test_agent_runs validate constraint test_agent_runs_error_code_check;
