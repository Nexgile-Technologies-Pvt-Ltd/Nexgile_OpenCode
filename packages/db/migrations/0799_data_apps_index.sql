-- migrate: no-transaction
-- ACR-8 (#2463): who confirmed that the account of a system that is no database can only read, for the day on which that person is deleted. A build that failed leaves an index that is not
-- valid, so it goes first.
drop index concurrently if exists data_connections_reading_confirmed_by_idx;
create index concurrently data_connections_reading_confirmed_by_idx on data_connections (reading_confirmed_by) where reading_confirmed_by is not null;
