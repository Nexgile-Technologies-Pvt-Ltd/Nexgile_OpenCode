-- 0290_planned_pauses: the hours in which a system of the customer is down as planned (#2215). A pause can have an end, and one can be planned: once, or each week between
-- two times on the clock of the area. docs/agents/stops.md#a-pause-that-is-planned

alter table stops
  add column until timestamptz,                    -- it ends by itself then. Null: a person takes it away
  add column planned_id text,                      -- the plan that it comes from, which can be gone
  add column planned_from timestamptz,             -- the beginning that the plan said
  add constraint stops_until_check check (until is null or form = 'pause'),
  add constraint stops_planned_check check ((planned_id is null) = (planned_from is null) and (planned_id is null or area_id is not null));

create table planned_pauses (
  area_id text not null references areas (id),
  id text not null,
  covers text not null check (covers in ('workflow', 'agent', 'tool', 'connection', 'model', 'area')),
  target text not null default '',
  allows_reserve boolean not null default false,
  reason text not null check (length(reason) between 1 and 2000),
  times jsonb not null check (jsonb_typeof(times) = 'object'), -- { "once": … } or { "eachWeek": … }
  time_zone text not null,                         -- that of the area when `next_at` was worked out
  next_at timestamptz not null,                    -- when it begins or ends next
  set_by text not null,
  set_at timestamptz not null,
  primary key (area_id, id),
  check ((covers = 'area') = (target = '')),
  check (not allows_reserve or covers in ('model', 'connection'))
);

grant select, insert, update, delete on planned_pauses to nexgile_agents;

alter table planned_pauses enable row level security;
alter table planned_pauses force row level security;
create policy one_area on planned_pauses
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
