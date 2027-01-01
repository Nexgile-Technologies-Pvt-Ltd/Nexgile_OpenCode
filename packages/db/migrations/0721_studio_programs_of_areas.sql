-- TLK-3 (#2178): what programs can use in an area of a connected Runtime, so that Studio can show code that works there (docs/agents/ready-code.md).
--
-- studio_runtime_areas.programs: which of the parts for programs the area has, and the workflows and agents that an administrator there has opened over A2A,
-- each with the last part of its address. No key and nobody who may ask is in it. Null: the area has no part for programs, Studio is not told where the
-- Runtime is, or the Runtime is older than this.
--
-- Expand only: a column that is null.
alter table studio_runtime_areas add column programs jsonb check (jsonb_typeof(programs) = 'object');
