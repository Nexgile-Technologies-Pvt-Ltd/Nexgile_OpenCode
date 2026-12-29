-- QAL (#1865): the history of a project says what somebody deleted (docs/specs/versions.md).
--
-- The project's page "What happened" names what a line is about when it is read: the release, the term, the test run. What was deleted for good
-- has no name any more by then, and "Kim deleted a phase of the plan" said nothing about which. `object_name` holds the name that such a thing
-- had when it was deleted. It is written for the plan, the words and the settings of a project only, never for a file, a document, or anything
-- that not every member of the project may open. Null in every other row, and in the rows before this change.
--
-- The rows are insert-only, and the release before this one does not write the column.
alter table spec_activity add column object_name text;
alter table spec_activity add constraint spec_activity_object_name_check check (length(object_name) between 1 and 200) not valid;
alter table spec_activity validate constraint spec_activity_object_name_check;
