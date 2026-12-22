-- migrate: no-transaction
-- LNG-1.2 (#946): the files whose passages wait for a vector, the newest first, built concurrently so that uploads go on
-- during the build. Dropped first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists knowledge_files_vectors_model;
create index concurrently knowledge_files_vectors_model on knowledge_files (vectors_model, updated_at) where status = 'ready';
