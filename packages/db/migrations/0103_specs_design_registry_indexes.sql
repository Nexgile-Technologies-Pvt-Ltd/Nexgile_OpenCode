-- migrate: no-transaction
-- DOC-3: the documents of a design category (0102's `spec_documents.design_category_id`), for the foreign key when a
-- category is deleted (its documents' category becomes null) and for the count of a category's documents. Built
-- concurrently on the existing table; dropped first, because a failed build leaves an invalid index and the file
-- runs again from the top.
drop index concurrently if exists spec_documents_design_category_idx;
create index concurrently spec_documents_design_category_idx on spec_documents (org_id, design_category_id) where design_category_id is not null;
