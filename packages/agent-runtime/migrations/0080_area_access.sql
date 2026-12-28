-- 0080_area_access: the account of an area at a business system, to which an administrator has agreed on a page of that system (CNX-3, #2011),
-- and what the last look at a connection has found: whose account it is, and what it may do.

create table area_access (
  area_id text not null,
  connection text not null,
  state text not null check (state in ('ready', 'over', 'taken_back')),
  ciphertext bytea,                                -- the tokens, bound to the area and the connection
  key_id text,
  agreed_by text not null,                         -- the administrator. The account stays the one of the area when they leave
  connected_at timestamptz not null,
  changed_at timestamptz not null,
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade,
  check ((state = 'ready') = (ciphertext is not null and key_id is not null))
);

create table connection_looks (
  area_id text not null,
  connection text not null,
  looked_at_what text not null,                    -- a digest of the settings and of the sign-in: of others, this row says nothing
  problem_code text,                               -- why it could not sign in. Null: it could
  problem text,
  account_id text,                                 -- as the system calls the account
  account_name text,
  granted text,                                    -- its rights in the words of the service. Null: nobody says
  at timestamptz not null,
  primary key (area_id, connection),
  foreign key (area_id, connection) references connections (area_id, name) on delete cascade,
  check ((problem_code is null) = (problem is null)),
  check ((problem_code is null) = (account_id is not null and account_name is not null))
);

-- where the place that made these systems takes orders, such as the one for another account. Null: made before this version
alter table try_worlds add column url text;

grant select, insert, update, delete on area_access to nexgile_agents;
grant select, insert, update, delete on connection_looks to nexgile_agents;

alter table area_access enable row level security;
alter table area_access force row level security;
create policy one_area on area_access
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table connection_looks enable row level security;
alter table connection_looks force row level security;
create policy one_area on connection_looks
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
