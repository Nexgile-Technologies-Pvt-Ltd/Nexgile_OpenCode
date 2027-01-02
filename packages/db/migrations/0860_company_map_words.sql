-- CMP-8 (#2440): how many rows of an object have the words by which numbers of the company map choose them, such as `open` (apps/platform-api/src/company-map/watch/count-words.ts,
-- docs/cloud/company-map-changes.md). Behind cloud.company_map, off. Numbers, words of the map, and names of tables and columns; never a row of a source, and no word that only a source has.
--
-- company_map_key_counts has one row for each object with such a number now, beside the things, links and matches, which comes and goes with its entry.
-- words: for an object alone. of: the digest of its text. wanted: for each column the words of the numbers. found: how many rows had each of them the last time, and how many other values the column
--   has; null: nobody has counted yet.
--
-- Expand only: a column that may be null, and a wider check.
alter table company_map_key_counts add column words json;
alter table company_map_key_counts drop constraint company_map_key_counts_kind_check;
alter table company_map_key_counts add constraint company_map_key_counts_kind_check check (kind in ('thing', 'link', 'match', 'object')) not valid;
alter table company_map_key_counts validate constraint company_map_key_counts_kind_check;
-- an object has no keys to be counted, and nothing else has words
alter table company_map_key_counts drop constraint company_map_key_counts_check;
alter table company_map_key_counts add constraint company_map_key_counts_check check (((kind = 'object') = (words is not null)) and (kind = 'object' or (pairs is null) = (counted_at is null))) not valid;
alter table company_map_key_counts validate constraint company_map_key_counts_check;
