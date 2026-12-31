-- What is open for an area in the places outside of its network, where its code or its browsers may run (APP-4, #2149): a machine at E2B, a browser at Browserbase.
-- An entry stands here before the service is asked, and goes away when the session is ended there. docs/agents/outside-places.md
create table outside_sessions (
  area_id text not null references areas (id),
  id uuid not null,                       -- the name that the Runtime gives it over there, too
  place text not null check (length(place) between 1 and 40),
  settings jsonb not null,                -- how it is ended: the address of the service and the place of the key, and never the key
  theirs text check (length(theirs) between 1 and 500), -- its number over there. Null: nobody has heard it yet
  began_at timestamptz not null,
  held_until timestamptz not null,        -- the program that uses it says again and again that it does
  ends_at timestamptz not null,           -- the service itself ends it then, whatever happens here
  primary key (area_id, id)
);
create index outside_sessions_held_idx on outside_sessions (held_until);
create index outside_sessions_place_idx on outside_sessions (area_id, place);

grant select, insert, update, delete on outside_sessions to nexgile_agents;
alter table outside_sessions enable row level security;
alter table outside_sessions force row level security;
create policy one_area on outside_sessions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
