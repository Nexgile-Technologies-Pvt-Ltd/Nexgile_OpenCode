-- EAS-4 (#2278): a large file that a person adds goes on where it stopped (apps/platform-api/src/modules/storage/objects-service.ts).
--
-- * `objects.upload_id`: the upload in parts that the bytes of a `pending` object come with; null for one that comes in one piece, and
--   once the parts are joined.
-- * `objects.parts`: the numbers of the parts that have arrived, in order.
--
-- Expand only: two columns that may be empty, which nothing before this release reads.
alter table objects add column if not exists upload_id text check (upload_id is null or char_length(upload_id) between 1 and 1024);
alter table objects add column if not exists parts integer[] check (parts is null or cardinality(parts) <= 10000);
