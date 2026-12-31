-- EAS-4 (#2278): a hundred files at once (apps/platform-api/src/knowledge/uploads.ts).
--
-- * `knowledge_files.added_as`: the name that a file of a chosen folder had there, when another folder's file has it here already and this
--   one is kept as `<name> (2)`. The same folder chosen again finds its file by it. Null for every other file, and after a rename.
-- * `knowledge_versions.extent`: how much was read of it, `{"unit": "pages", "count": 84}` (apps/platform-api/src/knowledge/added.ts). Null
--   for a version that was read before this release, and for one of which nothing is counted.
-- * `jobs.turn`: how many jobs of the same person waited when this one was queued (packages/db/src/jobs.ts): whoever adds one file is
--   served between the hundred of somebody else.
--
-- Expand only: columns that may be empty and one with a default, that nothing before this release reads.
alter table knowledge_files add column if not exists added_as text check (added_as is null or char_length(added_as) between 1 and 255);
alter table knowledge_versions add column if not exists extent jsonb;
alter table jobs add column if not exists turn integer not null default 0;
