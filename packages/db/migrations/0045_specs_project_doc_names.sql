-- migrate: no-transaction
-- SPC-08: a product or steering document's name is its file name in the repository (`<steering_root>/<name>.md`,
-- SPC-13), so it is unique in the project across both kinds, not only within one kind as SPC-01's
-- `spec_documents_project_kind_name_key` makes it. Like that index it covers soft-deleted documents too, so a name
-- stays taken for the 30 days a deleted document can still be restored, and a restore never clashes. The create route
-- inserts with `on conflict do nothing` and answers 409 `name_taken` when this index refuses the row, so two parallel
-- requests (or two starter-set calls) cannot both create a document of one name.
-- Built concurrently on the existing table; dropped first, because a failed build leaves an invalid index and the
-- file runs again from the top. No route made product or steering documents before SPC-08, so no two rows share a
-- name and the unique build cannot fail on old data.
drop index concurrently if exists spec_documents_project_doc_name;
create unique index concurrently spec_documents_project_doc_name on spec_documents (project_id, name)
  where spec_id is null and kind in ('product', 'steering');
