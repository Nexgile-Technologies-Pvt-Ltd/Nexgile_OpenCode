-- migrate: no-transaction
-- #1629: the words of the passages in Specs, each with the organisation that wrote it. `spec_search_chunks_tsv` (0075) and
-- `spec_search_chunks_search_words` (0161) hold the words of all organisations together, so a search read every passage
-- with a usual word, whoever wrote it. With the organisation as a second column, a GIN index answers both conditions
-- together: `tsv @@ …` and `array[org_id] @> array[…]`. An array of one, because GIN has no operators for a uuid alone
-- without the extension btree_gin, which the migrating role may not create everywhere.
--
-- The first column alone is served as by the indexes they replace, so the release before this one searches as it did.
-- Built concurrently, so searches and writes go on; each dropped first, because a failed build leaves an invalid index and
-- the file runs again from the top.
drop index concurrently if exists spec_search_chunks_org_tsv;
create index concurrently spec_search_chunks_org_tsv on spec_search_chunks using gin (tsv, (array[org_id]));
drop index concurrently if exists spec_search_chunks_org_search_words;
create index concurrently spec_search_chunks_org_search_words on spec_search_chunks using gin (search_words, (array[org_id])) where search_words is not null;
drop index concurrently if exists spec_search_chunks_tsv;
drop index concurrently if exists spec_search_chunks_search_words;
