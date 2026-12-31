-- EVA (#2412): all cases of a test set can run with the tests of a release (apps/platform-api/src/studio/tests/release-cases.ts,
-- docs/agents/test-sets.md, "What runs where").
--
-- studio_test_sets.all_with_release: somebody who may lock cases said that the open ones run with a release too, and not only the locked ones. False for
-- every set that is there already. A set of real runs always runs whole, and never has it.
--
-- studio_test_cases.last_tests: what came out of an open case when it last ran with the tests of the project, as `{report, at, version, runs, passed, why}`.
-- `why` is a sentence of the program and no word of the case. Null: it never did, or somebody changed the case since. A locked case has none.
--
-- Expand only: a constant and a null in every row of before.
alter table studio_test_sets
  add column all_with_release boolean not null default false,
  add constraint studio_test_sets_release_check check (not all_with_release or tests_kind <> 'runs') not valid;
alter table studio_test_sets validate constraint studio_test_sets_release_check;

alter table studio_test_cases
  add column last_tests json check (octet_length(last_tests::text) <= 2048),
  add constraint studio_test_cases_last_open_check check (last_tests is null or not locked) not valid;
alter table studio_test_cases validate constraint studio_test_cases_last_open_check;
