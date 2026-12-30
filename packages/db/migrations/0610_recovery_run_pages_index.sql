-- migrate: no-transaction
-- DGN-2 (#2257): one page for a part in a run. Built while runs go on writing; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists recovery_areas_page_key;
create unique index concurrently recovery_areas_page_key on recovery_areas (org_id, run_id, page_key) where page is not null;
