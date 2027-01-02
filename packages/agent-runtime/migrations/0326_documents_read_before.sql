-- 0326_documents_read_before: what runs have read before 0325. A migration of its own, because it goes through the rows of a large table.
select set_config('agent_runtime.area_id', '*', true);
insert into documents_read (area_id, document, version, run_id, at)
  select o.area_id, encode(sha256(convert_to(d.page, 'UTF8')), 'hex'), left(d.version, 200), o.run_id, min(o.at)
  from observations o join runs r on r.area_id = o.area_id and r.id = o.run_id join cases c on c.area_id = r.area_id and c.id = r.case_id
    cross join lateral jsonb_to_recordset(o.documents) d (page text, version text)
  where o.documents is not null and not r.is_test and not c.is_try and d.page is not null and d.version is not null
  group by o.area_id, d.page, left(d.version, 200), o.run_id
  on conflict (area_id, document, version, run_id) do nothing;
