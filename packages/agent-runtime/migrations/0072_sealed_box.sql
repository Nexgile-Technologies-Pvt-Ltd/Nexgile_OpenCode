-- 0072_sealed_box: whether code may run in the sealed boxes for an area (SBX-1, #2072).
--
-- Without a row it may not. Who turned it on and off before stands in the record of the area.

create table code_switches (
  area_id text primary key references areas (id),
  is_on boolean not null,
  reason text not null,
  set_by text not null,                            -- a person, or key:<id> of an access key
  set_at timestamptz not null
);

grant select, insert, update on code_switches to nexgile_agents;

alter table code_switches enable row level security;
alter table code_switches force row level security;
create policy one_area on code_switches
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
