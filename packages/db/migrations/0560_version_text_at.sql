-- QAL (#1865): when the text that a version holds was written (apps/platform-api/src/specs/collab/versions.ts, docs/specs/versions.md).
-- An automatic version is saved two minutes after the last word, or up to thirty minutes later while people go on. "Restore the spec to a
-- point in time" looked at when a version was saved, and so took a text that was half an hour too old for a time just after somebody had
-- typed, although a version saved a moment later holds exactly the text of that time.
--
-- One column: spec_documents.text_changed_at at the moment the version is written. Null for the versions of before and for a text that was not
-- changed since it came (a template, a copy, an import): those count by created_at, as until now. A row has the policies of its table.
-- Expand only: a new nullable column.
alter table spec_document_versions add column text_at timestamptz;
