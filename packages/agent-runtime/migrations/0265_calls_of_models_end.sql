-- 0265_calls_of_models_end: a call of a model that no page shows any more goes (END-5, #2215). docs/agents/models.md#how-long-a-model-takes
-- There is one row for each call, and the page looks at the last 30 days. What a run has used stays in `run_facts` and `run_uses`, and each call in its record.
grant delete on model_calls to nexgile_agents;
