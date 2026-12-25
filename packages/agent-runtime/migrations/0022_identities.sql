-- 0022_identities: each agent, and each workflow that calls a system itself, with the person who answers for it, its last day, and the
-- connections that it may use (GTW-7, #1384). Whoever has no row here gets to no business system.

create table identities (
  area_id text not null references areas (id),
  kind text not null check (kind in ('agent', 'workflow')),
  package text not null,
  id text not null,                                -- its id in the package
  sponsor text not null references people (id),
  until date not null,                             -- its last day, in the time zone of the area
  sponsor_gone_at timestamptz,                     -- the sponsor has no access to the area any more: 14 days later it pauses
  told_until date,                                 -- the operators have heard that this last day is near
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (area_id, kind, package, id)
);
create index identities_sponsor_idx on identities (sponsor);

create table identity_connections (
  area_id text not null,
  kind text not null,
  package text not null,
  id text not null,
  connection text not null,                        -- as the package names it
  account text not null,                           -- the connection of the area whose address and secret are used: the same one, or one with an account of its own
  primary key (area_id, kind, package, id, connection),
  foreign key (area_id, kind, package, id) references identities (area_id, kind, package, id) on delete cascade
);

grant select, insert, update, delete on identities, identity_connections to nexgile_agents;

alter table identities enable row level security;
alter table identities force row level security;
create policy one_area on identities
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table identity_connections enable row level security;
alter table identity_connections force row level security;
create policy one_area on identity_connections
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
