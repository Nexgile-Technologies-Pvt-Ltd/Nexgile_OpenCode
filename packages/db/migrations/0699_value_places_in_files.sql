-- SOU-3 (#2253), the walk of its epic #2223: a value that changed still stands in the files of Knowledge, such as the brief that a meeting
-- overruled (apps/platform-api/src/specs/value-changes, docs/specs/value-changes.md).
--
-- value_change_places.found_on 'file': a passage of a file. object_id is the file, field the passage by which the page of the file opens at it.
-- stays 'file': nobody changes what somebody wrote then; it is told, and that is all.
--
-- Expand only: one more word in two lists.
alter table value_change_places drop constraint value_change_places_found_on_check;
alter table value_change_places add constraint value_change_places_found_on_check
  check (found_on in ('page', 'title', 'test', 'data', 'item', 'term', 'comment', 'drawing', 'code', 'release', 'file')) not valid;
alter table value_change_places validate constraint value_change_places_found_on_check;
alter table value_change_places drop constraint value_change_places_stays_check;
alter table value_change_places add constraint value_change_places_stays_check check (stays in ('finished', 'approved', 'signed', 'released', 'file')) not valid;
alter table value_change_places validate constraint value_change_places_stays_check;
