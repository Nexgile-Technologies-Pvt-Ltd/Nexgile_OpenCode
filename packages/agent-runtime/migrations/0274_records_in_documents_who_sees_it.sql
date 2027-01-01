-- 0274_records_in_documents_who_sees_it: what a document names from the company map, such as its customer, is seen by whoever sees the document (0257, GRD-3).
-- Every question for a person begins with the document already. This is the second wall, as for everything else that is made out of a document.
create policy who_sees_it on knowledge_document_records as restrictive for select
  using (not (case when (select current_setting('agent_runtime.hidden', true) <> '') then hides_document(area_id, document_id) else 0 end = 1));
