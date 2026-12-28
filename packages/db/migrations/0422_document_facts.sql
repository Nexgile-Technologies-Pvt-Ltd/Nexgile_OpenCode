-- What the home of a project counts, without reading a text (docs/specs/getting-started.md#the-five-numbers, SHL-2).
--
-- Three facts of a requirement, a bug report, a design and a feature, worked out from its text after each new revision
-- (`apps/platform-api/src/specs/document-facts.ts`), as `rules_revision` is for the rules of a feature:
-- - facts_revision: the revision of the text they were worked out from; behind or null, they are worked out again;
-- - is_written: it holds text of its own, and nothing of the starter text is left to fill in;
-- - criterion_ids: the acceptance criteria of a requirements document or a bug report, in the order of the text. Ids, never words.
--
-- Expand only: the release before this one leaves the new columns alone, and a job fills them for the documents that are there.
alter table spec_documents
  add column if not exists facts_revision bigint,
  add column if not exists is_written boolean,
  add column if not exists criterion_ids text[];
