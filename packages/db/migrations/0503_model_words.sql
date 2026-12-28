-- CWK-7 (#1921): three words in place of the names of models, Recommended, Strong and Quick (docs/cloud/organisation-ai.md, "Models for
-- hard and for simple work"; apps/platform-api/src/modules/ai-settings/model-words.ts).
--
-- org_ai_policies.model_words: which model of which shared connection stands behind each word: an object with the keys recommended, strong
-- and quick, each {connection, model}, the connection by its slug. Null: nobody chose, and a run works as it did before. It has a version
-- of its own, so that an open form of the policies still saves.
--
-- work_items.model_word: the word that a person chose for the item; null is Recommended.
--
-- work_item_runs.model_word: the word that the run works by, and work_item_runs.models what it stood for when the run began: the agents of
-- the run with their models, and the models that were chosen for a word and no longer offered. Null for a run that names no model.
--
-- work_item_run_steps.models: which model did the step, and what each cost (USD): a list of {role, kind, model, costUsd, insteadOf}.
--
-- agent_jobs.model_word: how hard the person who made the automation said its job is. Null: nobody was asked, and the job runs on the
-- project's default model.
--
-- Expand only: columns that the release before this one leaves alone.
alter table org_ai_policies
  add column model_words jsonb check (jsonb_typeof(model_words) = 'object'),
  add column model_words_version integer not null default 0 check (model_words_version >= 0),
  add column model_words_at timestamptz;
alter table work_items add column model_word text check (model_word in ('strong', 'quick'));
alter table work_item_runs
  add column model_word text not null default 'recommended' check (model_word in ('recommended', 'strong', 'quick')),
  add column models jsonb check (jsonb_typeof(models) = 'object');
alter table agent_jobs add column model_word text check (model_word in ('recommended', 'strong', 'quick'));
alter table work_item_run_steps add column models jsonb not null default '[]' check (jsonb_typeof(models) = 'array');
