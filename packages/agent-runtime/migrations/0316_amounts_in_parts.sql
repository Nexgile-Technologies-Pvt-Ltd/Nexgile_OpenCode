-- 0316_amounts_in_parts: a refund of 2,495 euros waited for a person, and five of 499 to the same customer went out at once (#2215). So what goes out without a yes is added up
-- for whomever the package names. docs/agents/approvals.md#a-large-amount-in-small-parts

-- One line for each action that went out without a yes. For whom it was stands nowhere: `belongs` is a digest with a key of the Runtime that is never in the database.
create table amounts_in_parts (
  area_id text not null,
  attempt_id text not null,
  belongs text not null,
  currency text not null default '',                 -- empty: it counts something else than money
  amount numeric(24, 6) not null check (amount >= 0),
  at timestamptz not null,
  primary key (area_id, attempt_id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade
);
create index amounts_in_parts_belongs_idx on amounts_in_parts (area_id, belongs, at);
create index amounts_in_parts_at_idx on amounts_in_parts (area_id, at);

grant select, insert, delete on amounts_in_parts to nexgile_agents;

alter table amounts_in_parts enable row level security;
alter table amounts_in_parts force row level security;
create policy one_area on amounts_in_parts
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
