-- DFT-3 (#1911): which side of a difference a person said is right (apps/platform-api/src/drift/differences/decide.ts,
-- docs/specs/drift-checks.md#the-page-of-a-difference).
--
-- drift_differences.right_position: the place (drift_difference_places.position) whose words are right, so that the others that say
-- something else have to change. The state alone cannot say it between two documents, nor when three sides say three things.
-- Null: nobody decided, or the answer named no side: then code_wrong means that the documents are right, and text_wrong
-- that the code is. No foreign key: the places of a document that is deleted for good go, and what was decided stays.
--
-- Expand only: a nullable column, metadata only. The release before this one neither reads nor writes it.
alter table drift_differences add column right_position smallint;
alter table drift_differences add constraint drift_differences_right_position_check check (right_position between 1 and 5) not valid;
alter table drift_differences validate constraint drift_differences_right_position_check;
