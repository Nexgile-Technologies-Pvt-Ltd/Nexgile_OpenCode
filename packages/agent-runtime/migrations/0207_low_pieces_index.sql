-- migrate: no-transaction
-- 0207_low_pieces_index: finds conversations and calls of tools of which a judge said that they are not good, for a look at what went wrong (EVA-7, #2192).
drop index concurrently if exists quality_pieces_low_idx;
create index concurrently quality_pieces_low_idx on quality_pieces (area_id, package, day desc) where is_low;
