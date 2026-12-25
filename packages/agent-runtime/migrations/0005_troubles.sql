-- 0005_troubles: what an operator has to see and act on, and what no run says alone (RTM-5, #1371), such as a model that its
-- vendor took away, or a key that is not accepted any more.

-- One row for each thing that is wrong. When it happens again, the row counts it, so a model that is asked every second
-- does not fill the page.
create table troubles (
  area_id text not null references areas (id),
  id text not null check (id ~ '^[0-9a-f]{64}$'),  -- the digest of the code and of what it is about
  code text not null check (length(code) between 1 and 100),
  about jsonb not null,                            -- names only, such as the connection and the model. Never a secret
  message text not null check (length(message) between 1 and 2000),
  first_at timestamptz not null,
  last_at timestamptz not null,
  times int not null default 1 check (times >= 1),
  noted_by text,                                   -- an operator read it. When it happens again, it is new again
  noted_at timestamptz,
  primary key (area_id, id),
  check ((noted_by is null) = (noted_at is null))
);
create index troubles_open_idx on troubles (area_id, last_at desc) where noted_at is null;

grant select, insert, update, delete on troubles to nexgile_agents;

alter table troubles enable row level security;
alter table troubles force row level security;
create policy one_area on troubles
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
