-- WHL-7 (#2250): a long run can begin without a repository (apps/platform-api/src/specs/recovery, docs/specs/recovery-runs.md, "A product without code").
--
-- recovery_runs.is_new: nothing of the product is built: the run reads what people wrote for it (its description, its first pages, Knowledge, the
-- answers of Get started) and no code. The questions whose answer changes the tree, with their answers, and what nobody wrote stand in `tree`.
--
-- recovery_features.later: it comes after the first release, so its page says what it is for and has no requirement. idea: no document asks for the
-- feature; why the agent thinks that people will expect it, empty when it did not say. Null: somebody asks for it.
--
-- Expand only: the release before this one never sees such a run, since it refuses one without a repository.
alter table recovery_runs add column is_new boolean not null default false;
alter table recovery_features add column later boolean not null default false;
alter table recovery_features add column idea text check (char_length(idea) <= 300);
