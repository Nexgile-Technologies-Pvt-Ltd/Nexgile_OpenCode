-- CMP-3 (#2435): an area of a Runtime can stop one of its connections, and then the list of sources says so. A word more in a check that no released program
-- writes against: the table came with 0777, and nothing has written into it yet.
alter table studio_runtime_sources drop constraint studio_runtime_sources_state_check;
alter table studio_runtime_sources add constraint studio_runtime_sources_state_check check (state in ('ready', 'failing', 'checking', 'paused'));
