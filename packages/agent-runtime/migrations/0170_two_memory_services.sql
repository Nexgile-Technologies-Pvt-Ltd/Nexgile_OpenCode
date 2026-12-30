-- 0170_two_memory_services: the memory of an area moves from one service of another company to another one without a stop here (REM-1, #2165).
--
-- While the entries go to the new service, agents go on with the old one. So one is used and one is on its way, never two of the same kind, and
-- each one that is left goes on until it has deleted everything.

drop index memory_services_one_idx;
create unique index memory_services_one_idx on memory_services (area_id, state) where state in ('moving', 'used');
create unique index memory_services_kind_idx on memory_services (area_id, kind) where state <> 'over';
