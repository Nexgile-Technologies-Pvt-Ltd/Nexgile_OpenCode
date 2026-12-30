-- 0205_looks_by_themselves: more signs that something went wrong, what kind of mistake a group is, and which groups became one (EVA-7, #2192). docs/agents/improve.md
--
-- Studio lets the work of an area be looked at again and again, and keeps what was found. So a group of before must be found again under its number, also when its cases are deleted.

-- error: the work ended with an error or not in time. asked_again: somebody asked the same once more after an answer. handed_over: somebody wanted a person in place of the agent, or a person
-- went on for it.
alter table wrong_cases drop constraint wrong_cases_kind_check;
alter table wrong_cases add constraint wrong_cases_kind_check check (kind in ('low_score', 'mark', 'repair', 'said_no', 'test', 'error', 'asked_again', 'handed_over')) not valid;
alter table wrong_cases validate constraint wrong_cases_kind_check;
-- The worst that a judge said of it. Null: no judge said how bad, or a program of before has written the row.
alter table wrong_cases add column severity text check (severity in ('critical', 'high', 'medium', 'low'));

-- What kind of mistake it is. Null: a program of before has made the group, and the next look that puts a case into it says it.
alter table wrong_groups add column kind text check (kind in ('goal', 'tool', 'value', 'sources', 'outdated', 'tone', 'slow', 'dear', 'other'));

-- Of two groups that turned out to be the same mistake, the cases of `from_id` are in `into_id`, and its own row is gone.
create table wrong_group_joins (
  area_id text not null references areas (id),
  from_id uuid not null,
  into_id uuid not null,
  package text not null,
  at timestamptz not null,
  primary key (area_id, from_id),
  check (from_id <> into_id)
);
create index wrong_group_joins_package_idx on wrong_group_joins (area_id, package, at desc);

-- What a message says of the answer before it: the same was asked once more, or a person is wanted. A program sets it when the message comes, out of the words of both.
alter table conversation_turns add column sign text check (sign in ('asked_again', 'handed_over'));

grant select, insert, update, delete on wrong_group_joins to nexgile_agents;
alter table wrong_group_joins enable row level security;
alter table wrong_group_joins force row level security;
create policy one_area on wrong_group_joins
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
