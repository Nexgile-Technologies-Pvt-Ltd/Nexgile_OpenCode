-- 0336_left_there: somebody puts something right by hand in the business system, and the next run changes it back (#2215). So the Runtime knows what its last action has
-- left at each record, and looks whether that still stands there before it leaves the same once more. docs/agents/changed-by-hand.md

-- One line for each action that can be looked at again. Which record it was and what was left there stands nowhere: both are digests with a key of the Runtime that is never in
-- the database, and that of what was left is another one for each record, so that nobody reads here that two customers have the same credit limit.
create table left_there (
  area_id text not null,
  attempt_id text not null,
  record text not null,
  value text not null,
  at timestamptz not null,
  -- A person was asked whether this is to stand there again, and said no. It holds as long as the record says what they have seen (`kept_now`, a digest too).
  kept_at timestamptz,
  kept_approval text,
  kept_now text,
  primary key (area_id, attempt_id),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade,
  check ((kept_at is null) = (kept_approval is null) and (kept_at is null) = (kept_now is null))
);
create index left_there_record_idx on left_there (area_id, record, at);
create index left_there_at_idx on left_there (area_id, at);

grant select, insert, delete on left_there to nexgile_agents;
grant update (kept_at, kept_approval, kept_now) on left_there to nexgile_agents;

alter table left_there enable row level security;
alter table left_there force row level security;
create policy one_area on left_there
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
