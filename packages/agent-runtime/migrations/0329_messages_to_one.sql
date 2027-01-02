-- 0329_messages_to_one: seven agents wrote to the same customer on one day, and none of them knew of the others (#2215). So what goes out to somebody is counted for the whole
-- area, where a rule asks for it. docs/agents/messages-to-one.md

-- One line for each address or telephone number that gets what an action sends. Whose it is stands nowhere: `print` is a digest with a key of the Runtime that is never in the database.
create table messages_to_one (
  area_id text not null,
  attempt_id text not null,
  print text not null,
  answers text,                                     -- the run that began with what they had written: its first answer is not counted
  at timestamptz not null,
  primary key (area_id, attempt_id, print),
  foreign key (area_id, attempt_id) references action_attempts (area_id, id) on delete cascade
);
create index messages_to_one_print_idx on messages_to_one (area_id, print, at);
create index messages_to_one_at_idx on messages_to_one (area_id, at);

grant select, insert, delete on messages_to_one to nexgile_agents;

alter table messages_to_one enable row level security;
alter table messages_to_one force row level security;
create policy one_area on messages_to_one
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
