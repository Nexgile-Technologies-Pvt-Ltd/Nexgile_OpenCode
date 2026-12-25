-- 0049_worker_offers: what workers offer, with the shapes, once for all workers that offer the same (ADK-4, #1477). A step looks for its
-- function by name and reads nothing else. `workers.functions` keeps the names, the versions and the kinds, for people.
create table worker_offers (
  area_id text not null,
  access_key text not null,
  offer text not null,                             -- the hash of everything that it offers
  function text not null,
  version text not null,
  kind text not null check (kind in ('read', 'action')),
  input jsonb,                                     -- the shapes, when the worker says them
  output jsonb,
  primary key (area_id, access_key, offer, function, version),
  foreign key (area_id, access_key) references access_keys (area_id, id) on delete cascade
);
create index worker_offers_function_idx on worker_offers (area_id, function, version);

-- Null: written by a program from before this migration. The worker asks again within half a minute, and says it then.
alter table workers add column offer text;

grant select, insert, delete on worker_offers to nexgile_agents;

alter table worker_offers enable row level security;
alter table worker_offers force row level security;
create policy one_area on worker_offers
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
