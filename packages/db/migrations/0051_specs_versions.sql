-- SPC-06: the history of spec documents (apps/platform-api/src/specs/versions). Additive columns on SPC-01's tables;
-- the indexes are built concurrently by the next file.
--
-- spec_document_versions:
-- - `revision`: the document's revision the version holds; `size_bytes`: its Markdown in UTF-8 bytes. Both null for
--   versions written before this migration (readers fall back to `octet_length(markdown)`).
-- - `authors`: the people whose stored changes are in this version and not in the previous one; `sources`: the kinds
--   of the server changes among them (`agent`, `import`, `restore`, …, SPC-02's `ServerChangeSource.kind`). Copied
--   from the document's lists below when the version is written. No foreign key can hold an array: OPS-07's account
--   deletion removes the person's id from both tables.
-- - `named_by`, `named_at`: who gave the version its current name, and when.
-- - `restored_from_version_id`: the version a `restore` version copied. A version a restore points to is never
--   pruned.
--
-- spec_documents:
-- - `authors_since_version`, `sources_since_version`: collected from `spec_document_updates` before compaction deletes
--   the updates it folds and when a version is written, so deleting old updates never loses who changed what; emptied
--   by each new version. `authors_upto_update_id`: the last update collected.
alter table spec_document_versions
  add column revision bigint check (revision >= 0),
  add column size_bytes integer check (size_bytes between 0 and 524288),
  add column authors uuid[] not null default '{}' check (cardinality(authors) <= 1000),
  add column sources text[] not null default '{}' check (cardinality(sources) <= 20),
  add column named_by uuid references users(id) on delete set null,
  add column named_at timestamptz,
  add column restored_from_version_id uuid references spec_document_versions(id) on delete set null;

alter table spec_documents
  add column authors_since_version uuid[] not null default '{}' check (cardinality(authors_since_version) <= 1000),
  add column sources_since_version text[] not null default '{}' check (cardinality(sources_since_version) <= 20),
  add column authors_upto_update_id bigint not null default 0;
