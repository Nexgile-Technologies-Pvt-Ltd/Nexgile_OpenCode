-- 0139_search_work_missing: documents that came onto their shelf at the same moment as the model that reads it (KBS-7, #2000). Neither saw the
-- other, so nobody was ever told to make their vectors, and they were found by their words alone. From now on one of the two waits; these are read now.

-- whoever brings a model locks the shelf, and PostgreSQL lets only those do it who may change a row
grant update on search_shelves to nexgile_agents;

select set_config('agent_runtime.area_id', '*', true);

insert into search_work (area_id, document_id, model, shelf_id, since)
select d.area_id, d.id, m.model, d.shelf_id, now()
from search_models m join search_documents d on d.area_id = m.area_id and d.shelf_id = m.shelf_id
where d.parts > 0
  and not exists (select 1 from search_work w where w.area_id = d.area_id and w.document_id = d.id and w.model = m.model)
  and not exists (select 1 from search_vectors v where v.area_id = d.area_id and v.document_id = d.id and v.model = m.model)
on conflict do nothing;
