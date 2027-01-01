-- SOU-4 (#2254): a rule that a meeting changed is changed everywhere (apps/platform-api/src/specs/value-changes, docs/specs/value-changes.md#a-rule-that-a-meeting-decided-anew).
--
-- value_changes.now of a rule was always null: the rule was gone. It may hold now what the rule says since somebody decided it anew.
-- Expand only: a check that lets in more than before.
alter table value_changes drop constraint value_changes_check;
alter table value_changes add constraint value_changes_kind_now_check check (kind = 'rule' or now is not null) not valid;
alter table value_changes validate constraint value_changes_kind_now_check;
