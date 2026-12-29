-- 0159_answers_not_right: what was wrong about an answer out of tables, and whoever answers for the meaning behind it hears of it (DAT-6, #2008).

alter table run_marks add column wrong text check (wrong in ('number', 'time', 'rows')); -- null: the person did not say
alter table run_marks add constraint run_marks_wrong_check1 check (wrong is null or not is_good);

-- One line for each number and table of the business map that the answer rested on. No question, no value and no text of a case.
create table answers_not_right (
  area_id text not null,
  run_id text not null,
  person_id text not null,                         -- who said it
  package text not null,
  entry text not null,                             -- 'number/<id>', 'object/<id>'
  title text not null,
  owner text not null,                             -- a role, or 'person:' and a name, as the package said it then
  wrong text not null check (wrong in ('number', 'time', 'rows')),
  at timestamptz not null,
  message_id text,                                 -- of the emails that say it; null: the owner had heard of this entry and not looked at it yet
  seen_by text,
  seen_at timestamptz,
  primary key (area_id, run_id, person_id, package, entry),
  foreign key (area_id, run_id, person_id) references run_marks (area_id, run_id, person_id) on delete cascade,
  check ((seen_by is null) = (seen_at is null))
);
create index answers_not_right_open_idx on answers_not_right (area_id, package, entry) where seen_at is null;
create index answers_not_right_message_idx on answers_not_right (area_id, message_id) where message_id is not null;

grant select, insert, update, delete on answers_not_right to nexgile_agents;

alter table answers_not_right enable row level security;
alter table answers_not_right force row level security;
create policy one_area on answers_not_right
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');

alter table notices drop constraint notices_kind_check;
alter table notices add constraint notices_kind_check check (kind in ('asked', 'remind', 'stand_in', 'answered', 'nobody', 'nobody_else', 'still_stopped', 'not_done', 'changed', 'no_look', 'not_right'));
