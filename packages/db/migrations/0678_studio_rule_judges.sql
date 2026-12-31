-- GRD-4 (#2182): how often the models of an area are right about the rules in words, and what they cost (docs/agents/checks-by-a-model.md).
--
-- studio_runtime_areas.judges: the models of the area that judge texts, as its Runtime tells them, each with its prices and its measures. A rule stands there
-- as a digest of its words and its texts, so no word of a rule is in it. Null: the area has no rules in words, the Runtime keeps it back, or it is older than this.
--
-- Expand only: a column that is null.
alter table studio_runtime_areas add column judges jsonb check (jsonb_typeof(judges) = 'array');
