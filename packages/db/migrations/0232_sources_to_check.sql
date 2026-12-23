-- TRC-2 (#929): the page "Sources to check" (apps/platform-api/src/specs/source-changes, docs/specs/sources.md).
--
-- requirement_sources.confirmed_at, confirmed_by, confirm_note: who said last that a place is still right after its
--   file or its lines of code changed, when, and what they wrote about it.
-- requirement_source_files.told_at: when the people of the document were told of this change; null: not told yet, or a new
--   change came since. One that was only read again (read_better) is told to nobody.
--
-- Expand only: four new columns that may be null. A change that is open already is not told of once more.
alter table requirement_sources
  add column confirmed_at timestamptz,
  add column confirmed_by uuid references users (id) on delete set null,
  add column confirm_note text check (char_length(confirm_note) between 1 and 500);
alter table requirement_source_files add column told_at timestamptz;
update requirement_source_files set told_at = now() where state <> 'same';
