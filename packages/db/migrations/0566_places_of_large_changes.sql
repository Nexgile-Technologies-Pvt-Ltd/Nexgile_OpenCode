-- RPO-14 (#1865): a large change on a release branch is kept with all its places (docs/specs/release-fixes.md).
--
-- A place takes about 350 bytes: the file's path, and the hashes of its lines and of up to six around them. 2,000 places, as when a name changes at
-- ten places in each of two hundred files, passed 512 KB. Then the check refused the row, the look at the branch failed, and since each look begins
-- at the last one that worked, no later change of that branch was looked at either. A change keeps the places of 4,000 lines and of the file that
-- passes them.
--
-- Only wider: the release before this one writes at most what the old check let through.
alter table release_fixes drop constraint release_fixes_places_check;
alter table release_fixes add constraint release_fixes_places_check check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 8388608) not valid;
alter table release_fixes validate constraint release_fixes_places_check;
