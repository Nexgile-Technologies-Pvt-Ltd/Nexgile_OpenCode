-- QAL (#1865): what a section of a work item said before it was changed (apps/platform-api/src/specs/work-items/program-work.ts,
-- docs/specs/work-items.md). A coding agent writes Purpose, Acceptance or Out of scope of forty items anew without a person's press, and
-- the history said that they changed and not what they had said, so that nobody could give them back.
--
-- One column on the history row of the change: a text, or the lines of Acceptance. The routes of the history do not send it with each row;
-- the removal of knowledge looks into it, and the export has it. The newest 50 of an item keep theirs. A row has the policies of its table.
-- Expand only: a new nullable column, without a value for the changes of before.
alter table work_item_events add column old_words jsonb
  check (old_words is null or (field in ('purpose', 'acceptance', 'outOfScope') and pg_column_size(old_words) <= 131072));
