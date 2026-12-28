-- 0088_connection_uses: when agents and workflows worked with a connection the last time, for whoever looks after it (CNX-3, #2011). It is
-- written at most once a minute for each connection, so it is not in the record and says nothing about a run.

create table connection_uses (
  area_id text not null,
  connection text not null,
  used_at timestamptz not null,
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade
);

grant select, insert, update, delete on connection_uses to nexgile_agents;

alter table connection_uses enable row level security;
alter table connection_uses force row level security;
create policy one_area on connection_uses
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
