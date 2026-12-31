-- 0219_bases_as_one: several knowledge bases of an area that are searched as one (KNW-8, #2162). docs/agents/knowledge-bases.md

-- A package names all bases with a label, and one that gets it later is searched from then on
alter table knowledge_bases add column labels text[] not null default '{}';
-- What people ask that this base answers. Beside its description, that says for which questions it is chosen
alter table knowledge_bases add column examples text[] not null default '{}';

-- How the bases of a group are chosen for a question in this area. No row: by the meaning of their descriptions
create table knowledge_choosing (
  area_id text primary key references areas (id),
  by text not null check (by in ('meaning', 'model')),
  most_usd numeric not null check (most_usd >= 0), -- the most that the choices of a model cost on one day
  changed_by text not null,
  changed_at timestamptz not null
);
create table knowledge_choosing_costs (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  usd numeric not null default 0,
  choices int not null default 0,
  primary key (area_id, day)
);

-- One run over the known questions of several bases: whether the right base is asked, and whether its part is among the first ones
create table knowledge_group_measurements (
  area_id text not null references areas (id),
  id uuid not null,
  place text not null,                             -- "+travel+it-help": these, in the order of the alphabet. "#service": all with this label
  bases text[] not null,                           -- those that were searched then
  by text not null check (by in ('meaning', 'model')),
  state text not null check (state in ('open', 'done', 'stopped', 'failed')),
  made_as text not null check (made_as in ('person', 'access_key', 'system')),
  made_by text not null,
  made_at timestamptz not null,
  ended_at timestamptz,
  tries int not null default 0,
  held_by text,
  held_until timestamptz,
  primary key (area_id, id)
);
create unique index knowledge_group_measurements_open_idx on knowledge_group_measurements (area_id, place) where state = 'open';
create index knowledge_group_measurements_list_idx on knowledge_group_measurements (area_id, place, id);

-- The questions of a measurement, from its beginning on, and what each one found. No text: that is looked up when somebody reads it
create table knowledge_group_measured (
  area_id text not null,
  measurement_id uuid not null,
  question_id uuid not null,
  base_id text not null,                           -- the right one: the base whose known question it is
  asked text[],                                    -- the bases that were asked for it. Null: its turn has not come yet
  place int check (place > 0),                     -- of the first right part, among those that an agent gets of all bases together
  alone int check (alone > 0),                     -- the same, when the right base alone is asked
  lacks text,                                      -- something was missing, such as the model for the meaning
  ms int check (ms >= 0),
  alone_ms int check (alone_ms >= 0),
  primary key (area_id, measurement_id, question_id),
  foreign key (area_id, measurement_id) references knowledge_group_measurements (area_id, id) on delete cascade,
  foreign key (area_id, question_id) references knowledge_questions (area_id, id) on delete cascade
);
create index knowledge_group_measured_question_idx on knowledge_group_measured (area_id, question_id);

grant select, insert, update, delete on knowledge_choosing, knowledge_choosing_costs, knowledge_group_measurements, knowledge_group_measured to nexgile_agents;

alter table knowledge_choosing enable row level security;
alter table knowledge_choosing force row level security;
create policy one_area on knowledge_choosing
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_choosing_costs enable row level security;
alter table knowledge_choosing_costs force row level security;
create policy one_area on knowledge_choosing_costs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_group_measurements enable row level security;
alter table knowledge_group_measurements force row level security;
create policy one_area on knowledge_group_measurements
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table knowledge_group_measured enable row level security;
alter table knowledge_group_measured force row level security;
create policy one_area on knowledge_group_measured
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
