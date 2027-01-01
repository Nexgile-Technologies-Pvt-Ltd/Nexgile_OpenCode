-- SRC-17, END-5 (#2215): which page or file of a spec we asked Confluence or SharePoint for (apps/platform-api/src/specs/publishing/publish.ts,
-- docs/specs/publishing.md). Its answer can get lost after the page was made: the next run looks for that one before it asks again.
-- `{ targetId, documentId, name, mark }`: the title or the name of the file, and what tells that it is the one. Empty again once its id is known.
-- Expand only: one column that is empty at first; the release before this one does not know it.
alter table spec_publications add column asked jsonb check (jsonb_typeof(asked) = 'object');
