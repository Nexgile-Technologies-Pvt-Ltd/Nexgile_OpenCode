-- 0154_model_refuses: a model that does not take our key, or that its vendor does not have any more (OBS-4, #1971). docs/agents/alerts.md
--
-- Until now only a model that somebody else may step in for was written down. An alert asks about all that keeps a model from its work, also where a role
-- has a single model. Who may step in and when does not change: whoever reads this table for that leaves the two new reasons out.

alter table model_states drop constraint model_states_reason_check;
alter table model_states add constraint model_states_reason_check check (reason in ('away', 'slow', 'limit', 'refused', 'gone'));
