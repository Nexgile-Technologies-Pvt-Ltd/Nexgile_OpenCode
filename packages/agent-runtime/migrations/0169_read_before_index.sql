-- migrate: no-transaction
-- 0169_read_before_index: how many documents of a knowledge base an older version of the program has read (part of #1979). Mostly there is none, and
-- the page of a base asks for it every half a minute: with this index nobody looks through a hundred thousand documents to find none.
drop index concurrently if exists search_documents_reading_idx;
create index concurrently search_documents_reading_idx on search_documents (area_id, shelf_id, reading);
