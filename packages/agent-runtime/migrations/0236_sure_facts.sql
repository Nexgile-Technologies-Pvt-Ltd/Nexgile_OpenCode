-- 0236_sure_facts: how sure a model was of a fact that it has read out of a document (KNW-5, #2159). docs/agents/knowledge-facts.md

alter table knowledge_facts add column sure smallint check (sure between 0 and 100); -- in percent, as the model has said. Null: it has not said it, or nobody was asked
