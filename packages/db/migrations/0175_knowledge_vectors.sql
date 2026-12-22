-- LNG-1.2 (#946): a vector for each passage of Knowledge, so that LNG-1.3's search finds what a question means
-- (docs/adr/0021-search-by-meaning.md, apps/platform-api/src/knowledge/embed). The job `knowledge.embed` fills them in
-- after a file is ready; until then the file is found by words.
--
-- `embedding` is a real[] and not pgvector's own type, so this file runs on a server without that extension: search by
-- meaning is off there, and nothing else is. Where the extension is there, the migration runner makes the index over
-- `embedding::halfvec` after the last file (packages/db/src/vector.ts), and so also when it is installed later.
--
-- A vector goes with its passage, and a passage with its file, version and organisation. `model` is in the key, so a new
-- model's vectors are filled in beside the old ones; those of the old one go as each file gets the new ones.
create table knowledge_chunk_vectors (
  chunk_id bigint not null references knowledge_chunks(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  model text not null check (length(model) between 1 and 200),
  embedding real[] not null check (cardinality(embedding) between 1 and 4000),
  primary key (chunk_id, model)
);
-- A small organisation is searched exactly, passage by passage, without the index over all of them.
create index knowledge_chunk_vectors_org_id_idx on knowledge_chunk_vectors (org_id, model);
alter table knowledge_chunk_vectors enable row level security;
alter table knowledge_chunk_vectors force row level security;
create policy org_isolation on knowledge_chunk_vectors
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_chunk_vectors as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_chunk_vectors as permissive for select to nexgile_backup using (true);

-- The model whose vectors every passage of the file has; null while one is missing. `vectors_until`: a worker computes
-- the file's vectors until then, so that no other takes the same file, and one that died gives it back.
alter table knowledge_files add column vectors_model text check (length(vectors_model) between 1 and 200);
alter table knowledge_files add column vectors_until timestamptz;
