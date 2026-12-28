-- 0081_passed_on_headers: headers from the start of a run go along with the calls of MCP servers (CNX-11, #2019).

-- `{ "x-acme-tenant": "north" }`, by names in small letters. Null: the start brought none of those that a connection of the area names. A run that
-- another one has started has those of that one. They go with the data of the case.
alter table runs add column passed_on jsonb check (jsonb_typeof(passed_on) = 'object');
