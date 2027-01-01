-- WLK-3 (#2285): since when a design is behind its requirements although its text is newer (apps/platform-api/src/specs/design-behind.ts,
-- docs/specs/value-changes.md). "Change the ticked ones" writes a new value into a design, and spec_documents.text_changed_at says from then
-- on that the design was written after its requirements. What else changed in these, and is still missing in the design, was then said to
-- nobody any more.
--
-- One column: the time up to which the design was in step. It is set when only a value, a name or a rule that is gone was put into a design
-- whose requirements changed in more than that, and null again as soon as somebody writes the design. A row has the policies of its table.
-- Expand only: a new nullable column.
alter table spec_documents add column behind_since timestamptz;
