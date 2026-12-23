-- 0317_test_evidence: DBR-7, lines of a test as evidence for a rule, and as what speaks against one.
--
-- A rule that no routine checks is sometimes checked by a test. Its lines are evidence of the kind `code` like any
-- other; what is known besides is whether the test runs. `on`: the lines stand in a test. `off`: the test is skipped or
-- commented out at the commit the lines were last compared with, so they show nothing. Null: not a test, or not looked
-- at yet (evidence from before this migration is looked at with the next push that touches its file).
--
-- open_point_sides gets the kind `code`: lines of a test that expects something else than a rule says (RUL-4). label is
-- where they stand, url the lines on the host, quote the lines.
--
-- Expand only. Rollback: drop the column, the lines stay evidence; delete the sides of the kind `code` and set the check
-- of 0273 again.

-- a nullable column without a default: the table is not rewritten
alter table requirement_source_code add column test_state text;
alter table requirement_source_code add constraint requirement_source_code_test_state_check check (test_state in ('on', 'off')) not valid;
alter table requirement_source_code validate constraint requirement_source_code_test_state_check;

alter table open_point_sides drop constraint open_point_sides_kind_check;
alter table open_point_sides add constraint open_point_sides_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'document', 'ticket', 'code')) not valid;
alter table open_point_sides validate constraint open_point_sides_kind_check;
