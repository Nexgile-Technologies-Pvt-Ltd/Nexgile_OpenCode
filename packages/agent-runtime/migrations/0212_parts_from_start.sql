-- 0212_parts_from_start: the parts with which an area begins when it is made (RDY-2, #2128). docs/agents/new-parts.md#on-from-the-start
--
-- An area that is there already began with none, and keeps that: nothing changes this column after the area is made. An administrator turns each of
-- them off like any other part.
alter table areas add column parts_from_start text[] not null default '{}';
