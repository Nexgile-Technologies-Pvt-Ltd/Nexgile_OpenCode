-- TIM-3 (#2263): which model a long recovery run takes for each step, and what it does while that model is away
-- (apps/platform-api/src/specs/recovery/step-models.ts, docs/specs/recovery-runs.md, "Which model does what").
--
-- recovery_runs.models: the models that the run began with, by kind (strong, quick): connection and model. A run keeps them while the organisation
-- offers them. Null: nothing of it began yet, or it takes the default. away: the models that it waits for, each with why (not_offered, no_answer),
-- since when, how often it was asked and when it is asked again. may_be_weaker: the person allowed a weaker model meanwhile. The pause
-- model_away: a model is not offered any more, or did not answer for some hours.
--
-- recovery_jobs.model, recovery_readings.model, rule_verdict_jobs.model: the model of this piece of work: connection, model, kind, the word of the run
-- when it began, and the model that it stands in for (insteadOf). Null: the default model, as in a run that began before this.
--
-- Expand only. No new table.
alter table recovery_runs add column models jsonb check (jsonb_typeof(models) = 'object' and octet_length(models::text) <= 4096);
alter table recovery_runs add column away jsonb not null default '[]'::jsonb check (jsonb_typeof(away) = 'array' and octet_length(away::text) <= 16384);
alter table recovery_runs add column may_be_weaker boolean not null default false;
alter table recovery_jobs add column model jsonb check (jsonb_typeof(model) = 'object' and octet_length(model::text) <= 4096);
alter table recovery_readings add column model jsonb check (jsonb_typeof(model) = 'object' and octet_length(model::text) <= 4096);
alter table rule_verdict_jobs add column model jsonb check (jsonb_typeof(model) = 'object' and octet_length(model::text) <= 4096);
alter table recovery_runs drop constraint recovery_runs_pause_check;
alter table recovery_runs add constraint recovery_runs_pause_check check (pause in ('person', 'budget', 'daily_limit', 'failures', 'agent_unavailable', 'part', 'model_away')) not valid;
alter table recovery_runs validate constraint recovery_runs_pause_check;
