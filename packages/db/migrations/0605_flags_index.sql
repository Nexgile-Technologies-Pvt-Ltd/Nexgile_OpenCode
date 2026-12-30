-- migrate: no-transaction
-- SOU-2 (#2252): the flags of 0586, each made once from its proposal, and those of a project by what they rest on. Built while people go on
-- writing; a build that failed leaves an index that is not valid, so it goes first.
drop index concurrently if exists spec_comment_threads_raised_from_idx;
create unique index concurrently spec_comment_threads_raised_from_idx on spec_comment_threads (org_id, raised_from) where raised_from is not null;
drop index concurrently if exists spec_comment_threads_flag_mark_idx;
create index concurrently spec_comment_threads_flag_mark_idx on spec_comment_threads (org_id, project_id, flag_mark) where flag_mark is not null;
drop index concurrently if exists spec_comment_threads_flag_place_idx;
create index concurrently spec_comment_threads_flag_place_idx on spec_comment_threads (org_id, project_id, flag_place) where flag_place is not null and status = 'open';
