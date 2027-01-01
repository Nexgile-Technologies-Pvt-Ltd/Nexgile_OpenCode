-- migrate: no-transaction
-- 0258_documents_without_class: finds the documents in which nobody has looked for a class of information yet (GRD-3, #2181). A program looks for them every half minute, and
-- where no area has a rule for classes nobody asks for them.
drop index concurrently if exists search_documents_no_class_idx;
create index concurrently search_documents_no_class_idx on search_documents (area_id, id) where not class_looked;
