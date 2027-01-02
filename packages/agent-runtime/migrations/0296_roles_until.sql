-- migrate: no-transaction
-- 0295_roles_until: the roles that end on a day are found at once (#2215), once a minute, in every area. Nearly no role has one.
drop index concurrently if exists area_roles_until_idx;
create index concurrently area_roles_until_idx on area_roles (area_id, until_day) where until_day is not null;
