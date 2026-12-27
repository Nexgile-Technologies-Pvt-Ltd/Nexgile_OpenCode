-- #1767: when the assistant of Studio changes a test of the project, or takes one out, it has to say why (apps/platform-api/src/studio/assistant,
-- docs/agents/assistant.md). The person reads the sentence beside the draft.
--
-- studio_drafts.tests_because: the assistant's reason. Empty: the draft leaves the tests of the project as they are.
--
-- Expand only: one column with a value for the drafts that are there.
alter table studio_drafts add column tests_because text not null default '' check (length(tests_because) <= 2000);
