-- 0041_rests_of_a_run: what the output of a run rests on (KDL-4, #1463). The step that started the run takes it over, so that an action behind
-- it looks at the same data again. These are numbers of observations and nothing personal, so they stay with the row.
alter table runs add column output_rests jsonb not null default '[]' check (jsonb_typeof(output_rests) = 'array');
