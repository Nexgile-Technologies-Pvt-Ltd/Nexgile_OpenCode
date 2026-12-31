-- TIM-3 (#2263): depth_checks.model: the model of a check that looks at the pages of a long run (DPH-5), as recovery_jobs.model has it: connection, model,
-- kind, the word of the run, and the model that it stands in for (insteadOf). Null: the project's quick model, as in every check that no run began.
--
-- Expand only. No new table.
alter table depth_checks add column model jsonb check (jsonb_typeof(model) = 'object' and octet_length(model::text) <= 4096);
