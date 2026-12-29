-- QAL-1 (#1954): the list of what was decided shows the words that were accepted (docs/specs/suggestions.md). When a person changed the words of an
-- agent's suggestion before accepting it, the list showed the agent's words as if they had been accepted.
--
-- spec_suggestions.accepted_text: the words as they were accepted, at most 16 KB, when somebody had changed what a program proposed; null for every
-- other suggestion, for the ones accepted before this column was there, and again once the decision is undone. after_text stays what was proposed.
--
-- Expand only: a new column.

alter table spec_suggestions add column accepted_text text;
