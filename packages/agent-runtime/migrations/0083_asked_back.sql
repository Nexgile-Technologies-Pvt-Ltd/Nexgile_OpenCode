-- 0082_asked_back: what a business system asks before it does the work, so that a person can answer (CNX-11, #2019).

create table asked_back (
  area_id text not null,
  run_id text not null,
  request_key text not null,                       -- the step or the call of an agent that wanted the work
  retries int not null check (retries >= 0),       -- how often an operator had let the step go again: then people are asked anew
  round int not null check (round > 0),            -- the system can ask once more after an answer
  asks json not null,                              -- its questions in their order (jsonb forgets it), and the text that goes back to it as it came
  observation_id text,                             -- the read that came of it: whoever reads the same again answers the same
  created_at timestamptz not null,
  primary key (area_id, run_id, request_key, retries, round),
  foreign key (area_id, run_id) references runs (area_id, id)
);
create index asked_back_observation_idx on asked_back (area_id, observation_id) where observation_id is not null;

grant select, insert, update, delete on asked_back to nexgile_agents;

alter table asked_back enable row level security;
alter table asked_back force row level security;
create policy one_area on asked_back
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
