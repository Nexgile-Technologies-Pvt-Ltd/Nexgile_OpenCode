-- CTL-1 (#2381): work that waits for money (docs/cloud/budgets.md, "In a workspace").
--
-- spend_purses.ended_at: when the platform last told the runner of this purse that a budget is at its end. A workspace that sleeps until the next day, week or
--   month is woken when somebody changes a budget, if it was told so.
-- cowork_threads.pause 'ai_budget': the thread waits because a budget in money is used up, and goes on by itself.
--
-- test_agent_runs.error_code 'budget_ended': a run of the test agent stopped at the end of a budget in money.
--
-- Expand only: a new column that may be empty, and one more word in two lists.
alter table spend_purses add column ended_at timestamptz;
alter table cowork_threads drop constraint cowork_threads_pause_check;
alter table cowork_threads add constraint cowork_threads_pause_check check (pause in ('ai_limit', 'ai_failed', 'ai_budget')) not valid;
alter table cowork_threads validate constraint cowork_threads_pause_check;
alter table test_agent_runs drop constraint test_agent_runs_error_code_check;
alter table test_agent_runs add constraint test_agent_runs_error_code_check check (error_code in ('stopped', 'feature_disabled', 'run_not_in_progress', 'run_cost_limit', 'agent_not_ready', 'not_allowed',
  'runner_unavailable', 'lost', 'turn_failed', 'production_environment', 'running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended')) not valid;
alter table test_agent_runs validate constraint test_agent_runs_error_code_check;
