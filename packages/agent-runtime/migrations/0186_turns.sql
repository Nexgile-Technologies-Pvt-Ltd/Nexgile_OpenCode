-- 0186_turns: one change after the other in a thing of another system that takes no condition with a change, such as a workbook of Excel (ACT-1, #2135).
--
-- An attempt reads there whether everything is as it was meant, and writes then. Another one between the two would be overwritten, and nobody would
-- be told. So an attempt has the turn for that thing from before it reads until it is done. A program that is killed gives nothing back: its turn
-- is over at `until`, which a living program moves on.

create table turns (
  area_id text not null references areas (id),
  name text not null check (length(name) = 64),     -- a digest: which thing it is stands in the input of the attempt
  holder text not null check (length(holder) = 64), -- a digest of the number of the attempt, so a row says nothing about a run
  until timestamptz not null,
  primary key (area_id, name)
);

grant select, insert, update, delete on turns to nexgile_agents;

alter table turns enable row level security;
alter table turns force row level security;
create policy one_area on turns
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
