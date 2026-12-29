-- QAL (#1865): a change whose words are long is kept in the history like a short one (docs/specs/work-items.md, docs/specs/tests.md).
--
-- The rows of these three histories hold a value before and after a change: a reason of up to 2,000 characters, or the names of up to 100 criteria.
-- 4 KB were enough for that in English. In Japanese, Chinese or Hindi a character has three bytes, and a feature's name can be long: then the check
-- refused the row, and with it the change itself, so that "Blocked" with a long reason could not be saved. The number is that of `old_words` (0559).
--
-- Only wider: the release before this one writes at most what the old checks let through.
alter table work_item_events drop constraint work_item_events_old_check;
alter table work_item_events add constraint work_item_events_old_check check (old is null or pg_column_size(old) <= 131072) not valid;
alter table work_item_events drop constraint work_item_events_new_check;
alter table work_item_events add constraint work_item_events_new_check check (new is null or pg_column_size(new) <= 131072) not valid;
alter table test_case_events drop constraint test_case_events_old_check;
alter table test_case_events add constraint test_case_events_old_check check (old is null or pg_column_size(old) <= 131072) not valid;
alter table test_case_events drop constraint test_case_events_new_check;
alter table test_case_events add constraint test_case_events_new_check check (new is null or pg_column_size(new) <= 131072) not valid;
alter table test_bug_events drop constraint test_bug_events_old_check;
alter table test_bug_events add constraint test_bug_events_old_check check (old is null or pg_column_size(old) <= 131072) not valid;
alter table test_bug_events drop constraint test_bug_events_new_check;
alter table test_bug_events add constraint test_bug_events_new_check check (new is null or pg_column_size(new) <= 131072) not valid;
alter table work_item_events validate constraint work_item_events_old_check;
alter table work_item_events validate constraint work_item_events_new_check;
alter table test_case_events validate constraint test_case_events_old_check;
alter table test_case_events validate constraint test_case_events_new_check;
alter table test_bug_events validate constraint test_bug_events_old_check;
alter table test_bug_events validate constraint test_bug_events_new_check;
