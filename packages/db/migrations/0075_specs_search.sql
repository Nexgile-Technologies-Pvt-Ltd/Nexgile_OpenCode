-- SPC-14: the search over spec documents, product, steering and system design documents, comments and work items
-- (apps/platform-api/src/specs/search/, docs/specs/search.md).
--
-- spec_search_chunks: the searchable copies. A document is cut under its headings into chunks of at most 2,000
-- characters (`heading_path` is the headings above the chunk, such as "Requirement 2 > Acceptance Criteria"; `anchor`
-- says where it starts, `{ block, part?, taskId? }`); a comment is one chunk (its body without mention markup and the
-- quote of its thread; `anchor` `{ threadId, resolved }`), a work item one chunk (key, title, purpose, acceptance lines,
-- out of scope, label names; `anchor` `{ key }`). `text_hash` is the sha256 of the heading path, anchor and text, so
-- the indexer rewrites only chunks that changed. `tsv` weights the heading path first (A), then the text stemmed in
-- English (B, "locks" finds "locked") and as exact words of any language (C); `coalesce` because comments and items
-- have no heading path and `to_tsvector(NULL)` is NULL, which would make the whole `tsv` NULL.
--
-- Deletions never wait for the indexer: a spec or document deleted (soft deletes too), a comment deleted and a work
-- item deleted remove their chunks in the same transaction (the triggers below); a purge removes them through the
-- foreign keys. Restores are indexed again by the indexer (activity, the next revision, or the verify job).
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation and platform_roles policies,
-- indexes starting with org_id. Copies of customer content: gone with their source (docs/privacy/data-inventory.md).
-- Forward only (docs/cloud/database.md); the table starts empty and `specs:search:reindex` fills it.

create table spec_search_chunks (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  project_id uuid not null,
  object_type text not null check (object_type in ('document', 'comment', 'work_item')),
  object_id uuid not null,
  -- The document of a document chunk or of a comment's thread; null for a work item.
  document_id uuid,
  -- The spec of the document, thread or item; null for a project-level document or a backlog item.
  spec_id uuid,
  chunk_index integer not null check (chunk_index >= 0),
  heading_path text check (length(heading_path) <= 1000),
  anchor jsonb not null default '{}'::jsonb check (jsonb_typeof(anchor) = 'object' and pg_column_size(anchor) <= 2048),
  text text not null check (length(text) <= 65536),
  text_hash text not null check (text_hash ~ '^[0-9a-f]{64}$'),
  tsv tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(heading_path, '')), 'A')
    || setweight(to_tsvector('english', text), 'B')
    || setweight(to_tsvector('simple', text), 'C')
  ) stored,
  updated_at timestamptz not null default now(),
  check ((object_type = 'work_item') = (document_id is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade
);
create index spec_search_chunks_tsv on spec_search_chunks using gin (tsv);
create index spec_search_chunks_org_id_project_id_idx on spec_search_chunks (org_id, project_id);
-- The indexer reads and rewrites one object's chunks; the verify job compares them.
create index spec_search_chunks_object_idx on spec_search_chunks (org_id, object_type, object_id, chunk_index);
create index spec_search_chunks_document_idx on spec_search_chunks (org_id, document_id) where document_id is not null;
create index spec_search_chunks_spec_idx on spec_search_chunks (org_id, spec_id) where spec_id is not null;
alter table spec_search_chunks enable row level security;
alter table spec_search_chunks force row level security;
create policy org_isolation on spec_search_chunks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on spec_search_chunks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);

-- The chunks of what was just deleted, in the deleting transaction. It runs as its owner (the migrating role, which
-- the platform_roles policy lets see every row), so a delete cascaded by a purge removes chunks too; it touches only
-- rows of the deleted row's organisation.
create function spec_search_forget() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'specs' then
    delete from public.spec_search_chunks where org_id = old.org_id and spec_id = old.id;
  elsif tg_table_name = 'spec_documents' then
    delete from public.spec_search_chunks where org_id = old.org_id and document_id = old.id;
  elsif tg_table_name = 'spec_comments' then
    delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'comment' and object_id = old.id;
  elsif tg_table_name = 'work_items' then
    delete from public.spec_search_chunks where org_id = old.org_id and object_type = 'work_item' and object_id = old.id;
  end if;
  return null;
end
$$;
revoke all on function spec_search_forget() from public;

create trigger specs_search_forget after update of deleted_at on specs
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function spec_search_forget();
create trigger spec_documents_search_forget after update of deleted_at on spec_documents
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function spec_search_forget();
create trigger spec_comments_search_forget after update of deleted_at on spec_comments
  for each row when (new.deleted_at is not null and old.deleted_at is null) execute function spec_search_forget();
create trigger spec_comments_search_forget_delete after delete on spec_comments
  for each row execute function spec_search_forget();
create trigger work_items_search_forget after delete on work_items
  for each row execute function spec_search_forget();
