-- 0050_try_worlds: business systems that were made for one try of a draft (STU-10, #1411).
--
-- Names and addresses at a place for tests, so nothing of it is about a person.

create table try_worlds (
  area_id text not null references areas (id),
  case_id text not null,                           -- of the try. One that goes on from it has a row with the same world
  place text not null,                             -- where they were made, as the settings of the connection say
  world_id text not null,                          -- its name there
  urls jsonb not null,                             -- {"<system>": "<address for the connection>", ...}
  made_at timestamptz not null,
  taken_away_at timestamptz,                       -- the row stays with the case: it says that nobody can go on in this world
  primary key (area_id, case_id, place),
  foreign key (area_id, case_id) references cases (area_id, id)
);
create index try_worlds_there_idx on try_worlds (area_id, place, world_id) where taken_away_at is null;

grant select, insert, update on try_worlds to nexgile_agents;

alter table try_worlds enable row level security;
alter table try_worlds force row level security;
create policy one_area on try_worlds
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
