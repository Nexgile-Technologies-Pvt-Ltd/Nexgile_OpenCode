-- DFT-2 (#1910): the mark that a difference has on each passage of a document that it is about
-- (apps/platform-api/src/drift/differences/marks.ts, docs/specs/drift-checks.md#the-mark-on-a-document).
--
-- drift_difference_places.thread_id: the comment thread of the kind Differs on this passage; it is resolved when the document has nothing
-- to change any more, and opened again with the difference. Null: the passage has none (code, not merged yet, or nothing in the
-- document has to change), or its thread was removed.
--
-- Expand only: a nullable column, metadata only, with a foreign key that is checked after it is there. The release before this one neither
-- reads nor writes it. Its index is in 0439.
alter table drift_difference_places add column thread_id uuid;
alter table drift_difference_places
  add constraint drift_difference_places_thread_fk foreign key (org_id, thread_id) references spec_comment_threads (org_id, id) on delete set null (thread_id) not valid;
alter table drift_difference_places validate constraint drift_difference_places_thread_fk;
