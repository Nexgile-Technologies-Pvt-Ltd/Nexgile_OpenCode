-- needs: 0269
-- What the calls of models cost by the account that pays for them (#2215), so that somebody can lay it beside the bill of the maker. The bill has its own days
-- (UTC, and at Google those of California), and it has questions that no run has: judges, the search by meaning, and those whose answer nobody waited for.
create table costs_by_account (
  area_id text not null references areas (id),
  -- where the maker ends its days
  day date not null,
  connection text not null,
  -- of the connection, such as `azure-openai`
  kind text not null check (kind <> ''),
  model text not null,
  calls bigint not null default 0,
  calls_without_price bigint not null default 0,
  calls_estimated bigint not null default 0,
  -- they went out and no number came back. They are not in `calls`
  calls_unsure bigint not null default 0,
  tokens_in bigint not null default 0,
  tokens_cached bigint not null default 0,
  tokens_kept bigint not null default 0,
  tokens_out bigint not null default 0,
  searches bigint not null default 0,
  pictures bigint not null default 0,
  usd numeric not null default 0 check (usd >= 0),
  primary key (area_id, day, connection, kind, model)
);

grant select, insert, update, delete on costs_by_account to nexgile_agents;
alter table costs_by_account enable row level security;
alter table costs_by_account force row level security;
create policy one_area on costs_by_account
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
