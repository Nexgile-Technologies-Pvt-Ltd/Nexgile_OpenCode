-- migrate: no-transaction
-- LST-5 (#2405): who made the code of a relay and of a Runtime (0734), for the end of an account. Built while people go on writing; a build of an index that
-- failed leaves one that is not valid, so it goes first.
drop index concurrently if exists relays_code_made_by;
create index concurrently relays_code_made_by on relays (code_made_by) where code_made_by is not null;
drop index concurrently if exists studio_runtimes_code_made_by;
create index concurrently studio_runtimes_code_made_by on studio_runtimes (code_made_by) where code_made_by is not null;
