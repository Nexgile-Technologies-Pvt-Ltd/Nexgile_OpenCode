-- #2408: a copy of a project that stopped in the middle goes on (apps/platform-api/src/specs/project-copy.ts).
--
-- spec_project_copies gets
-- - `features`: BIG-1's choice, the features that were asked for (each with everything below it), so that who copies the rest
--   later copies no others. Null: all of them, and for a copy from before this migration.
-- - `attempt`: how often somebody began or went on with it. A part is written only by the attempt that the row names, so one
--   that was given up for lost and comes back writes nothing any more.
-- `parts` may be empty now: somebody who keeps a project as it is, although nothing was copied, asks for nothing more.
alter table spec_project_copies
  add column features uuid[] check (cardinality(features) between 1 and 1000),
  add column attempt integer not null default 1 check (attempt >= 1),
  drop constraint spec_project_copies_parts_check,
  add constraint spec_project_copies_parts_check check (cardinality(parts) <= 20);
