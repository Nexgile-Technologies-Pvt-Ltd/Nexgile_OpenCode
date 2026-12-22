-- migrate: no-transaction
-- REG-1: the sources that name an open point (what the point concerns, and its decision there), built concurrently on
-- the existing table so that writes go on during the build. Dropped concurrently first, because a failed build leaves an
-- invalid index and the file runs again from the top.
drop index concurrently if exists requirement_sources_ref_idx;
create index concurrently requirement_sources_ref_idx on requirement_sources (org_id, ref_id) where ref_id is not null;
