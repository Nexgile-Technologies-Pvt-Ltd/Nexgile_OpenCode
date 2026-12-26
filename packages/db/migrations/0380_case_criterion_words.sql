-- TST-1: a test case says when a criterion it checks has other words than when the case was linked to it
-- (apps/platform-api/src/testing/{store,service}.ts, docs/specs/tests.md).
--
-- test_case_criteria.criterion_key: the key of the words that the criterion had when a person last said that the case checks it,
-- as test_case_rules.rule_key (0326) keeps it for a rule. Null for a link from before, and for a criterion that the document did
-- not have then: such a link fits whatever the criterion says. Rows go with their case and spec, as before. Expand only.

alter table test_case_criteria add column criterion_key text check (char_length(criterion_key) between 1 and 100);
