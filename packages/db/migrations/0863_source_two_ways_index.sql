-- migrate: no-transaction
-- #2547: the people who said what a value of a passage means (0862 says what the columns are), for the foreign key to users. Built concurrently so that
-- writes go on during the build, and dropped concurrently first, because a failed build leaves an invalid index and the file runs again from the top.
drop index concurrently if exists requirement_sources_read_as_by;
create index concurrently requirement_sources_read_as_by on requirement_sources (read_as_by) where read_as_by is not null;
