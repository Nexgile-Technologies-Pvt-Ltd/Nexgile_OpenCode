-- 0234_changes_overview: what stands above the list of the changes (SEE-6, #2199). docs/agents/audit-overview.md
--
-- A request that somebody may not make is refused, and the record of the area does not know of it: nothing was changed. How many there were on a day says when
-- somebody tries more than they usually do. It is counted in an area that has the part `changes_overview`, never what was asked for.

create table refused_requests (
  area_id text not null references areas (id),
  day date not null,                               -- in the time zone of the area
  caller_kind text not null check (caller_kind in ('person', 'access_key')),
  caller_id text not null,
  requests int not null check (requests > 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (area_id, day, caller_kind, caller_id)
);
grant select, insert, update, delete on refused_requests to nexgile_agents;

alter table refused_requests enable row level security;
alter table refused_requests force row level security;
create policy one_area on refused_requests
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
