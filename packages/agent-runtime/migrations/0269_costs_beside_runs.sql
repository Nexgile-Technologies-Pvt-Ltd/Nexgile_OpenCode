-- What models cost beside the runs (#2215): a judge that looks at runs that are over, somebody's question about a run, a page that is read, a text that is
-- checked. Each of them had its own sum, or none, and no page said what all of them cost an area together.
create table costs_beside_runs (
  area_id text not null references areas (id),
  day date not null,
  -- for what a model was asked: one of BESIDE_RUNS
  what text not null check (what <> ''),
  -- so that many calls at the same moment do not wait for one row
  part smallint not null,
  calls bigint not null default 0,
  -- a model for which nobody has set a price
  calls_without_price bigint not null default 0,
  tokens_in bigint not null default 0,
  tokens_out bigint not null default 0,
  usd numeric not null default 0 check (usd >= 0),
  primary key (area_id, day, what, part)
);

grant select, insert, update, delete on costs_beside_runs to nexgile_agents;
alter table costs_beside_runs enable row level security;
alter table costs_beside_runs force row level security;
create policy one_area on costs_beside_runs
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
