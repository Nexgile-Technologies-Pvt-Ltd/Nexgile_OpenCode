-- 0165_measured_with: with which model for the meaning a knowledge base was measured, so that it is measured again when another one answers (KBS, #1964). docs/agents/knowledge-bases.md

-- The model whose vectors answered. Null: none did.
alter table knowledge_measurements add column model text;
select set_config('agent_runtime.area_id', '*', true);
update knowledge_measurements m set model = (
  select s.model from knowledge_bases b join search_models s on s.area_id = b.area_id and s.shelf_id = b.shelf_id
  where b.area_id = m.area_id and b.id = m.base_id and s.ready_at is not null order by s.made_at limit 1);
