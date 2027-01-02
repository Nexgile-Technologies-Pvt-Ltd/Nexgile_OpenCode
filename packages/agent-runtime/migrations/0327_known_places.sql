-- 0321_known_places: a letter said that a supplier had another bank account, and the next small invoice was paid to it without a word (#2215). So a package says what has to stay
-- as it was, and a person is asked about each other place. docs/agents/approvals.md#another-bank-account-than-before

-- One line for each action of which the package says so, with a yes or without one. Where it went and for whom stands nowhere: both are digests with a key of the Runtime that is
-- never in the database, and that of the place is another one for each of whom it is, so that nobody reads here that two of them have the same account.
create table known_places (
  area_id text not null,
  attempt_id text not null,
  belongs text not null,
  place text not null,
  at timestamptz not null,
  primary key (area_id, attempt_id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade
);
create index known_places_belongs_idx on known_places (area_id, belongs, at);
create index known_places_at_idx on known_places (area_id, at);

grant select, insert, delete on known_places to nexgile_agents;

alter table known_places enable row level security;
alter table known_places force row level security;
create policy one_area on known_places
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
