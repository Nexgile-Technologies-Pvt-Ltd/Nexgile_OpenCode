-- Browsers in an account outside on which agents work (APP-4, #2149). One copy of the Runtime has the line to a browser, and any copy can be asked for an act on it: an act for
-- another copy is written down here, and its answer comes back the same way. docs/agents/outside-places.md
create table outside_computers (
  area_id text not null references areas (id),
  id text not null check (length(id) between 1 and 200), -- the number of the computer, as `computers` makes it
  place text not null check (length(place) between 1 and 40),
  holder uuid not null,                   -- the program that has the line to it
  is_open boolean not null default false, -- false: it is on its way
  is_unwanted boolean not null default false, -- another program has asked for its end
  held_until timestamptz not null,        -- the holder says again and again that it lives
  primary key (area_id, id)
);
create index outside_computers_holder_idx on outside_computers (holder);
create index outside_computers_held_idx on outside_computers (held_until);

create table outside_computer_acts (
  area_id text not null,
  computer text not null,
  id uuid not null,                       -- of whoever waits: several can ask for the same act, and each gets the answer
  key text not null check (length(key) between 1 and 2000), -- of the act, which is done once
  ask bytea not null,                     -- encrypted with a key of the settings, as its answer: both can hold what a person has filled in
  ask_key text not null,
  answer bytea,                           -- null: it is not there yet
  answer_key text,
  asked_at timestamptz not null default now(),
  primary key (area_id, computer, id),
  foreign key (area_id, computer) references outside_computers (area_id, id) on delete cascade,
  check ((answer is null) = (answer_key is null))
);
create index outside_computer_acts_open_idx on outside_computer_acts (area_id, computer) where answer is null;

-- where the browser of a step was begun last. Null: in the own box
alter table computers add column place text check (length(place) between 1 and 40);
-- the last site that the Runtime refused to a browser outside, for the page that says where browsers run. It goes with the record of the run
alter table computers add column refused_site text check (length(refused_site) between 1 and 255);
alter table computers add column refused_at timestamptz;
alter table computers add check ((refused_site is null) = (refused_at is null));

grant select, insert, update, delete on outside_computers, outside_computer_acts to nexgile_agents;
alter table outside_computers enable row level security;
alter table outside_computers force row level security;
create policy one_area on outside_computers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table outside_computer_acts enable row level security;
alter table outside_computer_acts force row level security;
create policy one_area on outside_computer_acts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
