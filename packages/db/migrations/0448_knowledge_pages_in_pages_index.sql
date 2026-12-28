-- migrate: no-transaction
-- KNW-2 (#1941): a page is the page of one folder (0447_knowledge_pages_in_pages.sql).
drop index concurrently if exists knowledge_folders_page_key;
create unique index concurrently knowledge_folders_page_key on knowledge_folders (org_id, page_id) where page_id is not null;
