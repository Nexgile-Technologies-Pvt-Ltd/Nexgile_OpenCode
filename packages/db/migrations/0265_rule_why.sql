-- DBR-3.2 (#1012): why a rule is as it is, kept from the answer to "Why?" beside it
-- (apps/platform-api/src/specs/rule-why, docs/specs/rule-evidence.md).
--
-- requirement_sources: a source of the kind `change` is what somebody wrote about the change of the lines of code a rule
-- rests on: the words of a commit, a pull request, a ticket or a comment (`quote`), its name with the date of the change
-- (`label`), its address (`url`), and the project's connection of the repository (`ref_id`), which says who may read it.
--
-- Expand only: one more value of a check.
alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;
