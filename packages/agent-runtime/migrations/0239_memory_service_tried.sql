-- REM-2: when somebody has tried the memory service of an area the last time, and what came out: which calls do what they should, and how slow it is.
-- Null: nobody has since this version, and the page says nothing about it.
alter table memory_services add column tried_at timestamptz;
alter table memory_services add column tried jsonb;
