-- How complete a page is, without reading its text again (DPH-6 #2241, EAS-1 #2275, docs/specs/features.md#how-complete-a-page-is).
--
-- Facts of a requirements document and of a feature, worked out beside those of 0422 (`apps/platform-api/src/specs/document-facts.ts`):
-- - requirement_count, criterion_count: how many it has; what is still the template's own text is none;
-- - case_counts: for each case that somebody or an agent looked at, how many of its requirements settled it, ask about it and miss it
--   (`{"limits": [3, 0, 1]}`, packages/spec-model/src/page-depth.ts). Which cases are on is asked when they are added up;
-- - id_letters: of a feature, the letters of its numbers (`BAS` of `REQ-BAS-001`); opening_sentence: what it is about, in its first sentence;
-- - depth_revision: the revision of the text that all of these were worked out from. Another one than the text's, or null: they are worked out
--   again. A release that does not know them leaves it alone, and what is said about a case sets it to null.
--
-- Expand only: six nullable columns, filled by whoever counts next and by the job `specs.document_facts.catch_up`.
alter table spec_documents
  add column if not exists requirement_count integer,
  add column if not exists criterion_count integer,
  add column if not exists case_counts jsonb,
  add column if not exists id_letters text,
  add column if not exists opening_sentence text,
  add column if not exists depth_revision bigint;
