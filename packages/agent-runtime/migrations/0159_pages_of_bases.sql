-- 0159_pages_of_bases: a knowledge base reads scans and photos (KBS-10, #2094). docs/agents/knowledge-bases.md

-- A file of a base belongs to no run. Its words are encrypted with the key of the file, and go with it.
alter table read_pages alter column run_id drop not null;

-- Its text is found, and the pages that are pictures come next. That takes minutes, so these wait in a line of their own and hold up no other document.
alter table knowledge_items add column pictures boolean not null default false;
