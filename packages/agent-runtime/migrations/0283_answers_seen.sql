-- 0283_answers_seen: a system that was changed (#2215). What the answers to each read and action, and the events of each start, usually have in them, as counts: so that
-- somebody hears it when a field never comes any more, or no call gets an answer that fits. It holds names and shapes of the package and no word of a system. docs/agents/changed-systems.md
create table answers_seen (
  area_id text not null references areas (id) on delete cascade,
  -- The connection of the area. Of an event: nothing.
  connection text not null,
  package text not null,
  kind text not null check (kind in ('read', 'action', 'start')),
  tool text not null,
  -- Of the shape that the package names for it. Another shape begins anew.
  shape text not null,
  fields jsonb not null,
  works jsonb,
  -- What the operators have been told. Null: nothing stands against it.
  told text,
  seen_at timestamptz not null,
  primary key (area_id, connection, package, kind, tool, shape)
);

grant select, insert, update, delete on answers_seen to nexgile_agents;

alter table answers_seen enable row level security;
alter table answers_seen force row level security;
create policy one_area on answers_seen
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
