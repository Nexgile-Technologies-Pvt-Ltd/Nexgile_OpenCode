-- #2547: what a day or an amount means in the passage that a source quotes, where it can be read in two ways (docs/specs/sources.md).
--
-- requirement_sources.read_as: what people said, by the value as the passage writes it: {"03/04/2027": "2027-04-03", "1.500 EUR": "1500 EUR"}; null while nobody
--     said anything. It goes with the words of the passage: whoever takes those away empties it.
--   read_as_by, read_as_at: who said it last, and when. The person becomes null when they are deleted.
--
-- Expand only: new columns without a rewrite, the foreign key added `not valid` and validated afterwards. Its index is in
-- 0863_source_two_ways_index.sql, built concurrently.
alter table requirement_sources add column read_as jsonb check (read_as is null or (jsonb_typeof(read_as) = 'object' and pg_column_size(read_as) <= 8192));
alter table requirement_sources add column read_as_by uuid;
alter table requirement_sources add column read_as_at timestamptz;
alter table requirement_sources add constraint requirement_sources_read_as_by_fkey foreign key (read_as_by) references users (id) on delete set null not valid;
alter table requirement_sources validate constraint requirement_sources_read_as_by_fkey;
