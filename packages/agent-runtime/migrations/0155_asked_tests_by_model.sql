-- 0155_asked_tests_by_model: what the tests that somebody wanted again say about each model that worked in them, and about each agent (MDL, #1968).
-- docs/agents/models.md#compare-models
--
-- The report goes to Studio, and comes back only inside a release. Until then the page on which somebody chooses a model has nothing but these numbers.
-- `modelsInTests` of packages/agent-spec/src/test-report/by-model.ts: names, versions, tests, right answers, cost and time. Nothing of a case. Null: it ended before this.
alter table asked_tests add column by_model jsonb check (by_model is null or jsonb_typeof(by_model) = 'array');
