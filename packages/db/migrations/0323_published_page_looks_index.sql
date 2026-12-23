-- migrate: no-transaction
-- SRC-18 (#921): the specs whose published pages are looked at next, and those that wait for somebody to decide what was changed
-- there, for the job that asks for both every 15 seconds. Built concurrently so that writes go on during the build, and dropped
-- concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists spec_publications_look_idx;
create index concurrently spec_publications_look_idx on spec_publications (look_at) where look_at is not null;
drop index concurrently if exists spec_publications_edited_idx;
create index concurrently spec_publications_edited_idx on spec_publications (spec_id) where state = 'edited';
