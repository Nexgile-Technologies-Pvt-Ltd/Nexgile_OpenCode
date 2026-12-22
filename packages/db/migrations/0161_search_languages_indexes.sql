-- migrate: no-transaction
-- LNG-2: the words of 0160's passages that are not English alone, and the passages the job `search.languages` has not
-- read yet (empty once it is done). Built concurrently on the existing tables, so searches and writes go on during the
-- build; each dropped first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_chunks_search_words;
create index concurrently knowledge_chunks_search_words on knowledge_chunks using gin (search_words) where search_words is not null;
drop index concurrently if exists knowledge_chunks_unread;
create index concurrently knowledge_chunks_unread on knowledge_chunks (org_id, file_id) where search_configs is null;
drop index concurrently if exists spec_search_chunks_search_words;
create index concurrently spec_search_chunks_search_words on spec_search_chunks using gin (search_words) where search_words is not null;
drop index concurrently if exists spec_search_chunks_unread;
create index concurrently spec_search_chunks_unread on spec_search_chunks (org_id, object_type, object_id) where search_configs is null;
