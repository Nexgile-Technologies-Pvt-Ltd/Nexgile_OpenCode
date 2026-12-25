-- 0034_recovery: a database that came back from a backup is older than the business systems (SHP-2, #1438). The Runtime notices it, and lets
-- no action leave until an operator has opened the area again.

-- One row: which life of the installation these tables hold. Every few seconds the life counts a beat up here and leaves it in the object
-- store as a mark. A mark that is ahead of this row says that the row is an older copy, and then a new life begins.
create table installation (
  only_one boolean primary key default true check (only_one),
  life text not null,
  known jsonb not null default '[]',               -- lives that are no longer, or are not this one, the newest first
  beat bigint not null default 0 check (beat >= 0),
  beat_at timestamptz not null,
  is_marked boolean not null default false,        -- this life has left its mark once
  waits boolean not null default false,            -- it began after a restore, and leaves no mark before somebody has opened an area
  -- while it waits: the mark of the other life, to see whether that one still goes on
  other_life text,
  other_beat bigint,
  other_since timestamptz,
  other_moved_at timestamptz,
  other_looked_at timestamptz
);

-- What a restore means for one area. Open until an operator says that actions may leave again.
create table recoveries (
  area_id text not null references areas (id),
  id text not null,
  why text not null check (why in ('older', 'other', 'missing', 'by_hand')),
  began_at timestamptz not null,
  back_to timestamptz,                             -- the time of the backup, as far as it is known
  told_at timestamptz,                             -- when the operators and the record of the area were told
  -- the signed lists of the record that only their copies in the other place show: the next list gets the number after them
  lists_from int,
  lists_to int,
  opened_at timestamptz,
  opened_by text,
  reason text,
  look_until timestamptz,                          -- until then an action is looked for before it is done
  primary key (area_id, id),
  check ((opened_at is null) = (opened_by is null) and (opened_at is null) = (look_until is null)),
  check ((lists_from is null) = (lists_to is null) and lists_from <= lists_to)
);
create unique index recoveries_open_idx on recoveries (area_id) where opened_at is null;

-- A run that waits for an operator, because its action may have been done before the restore.
create table recovery_questions (
  area_id text not null,
  question_id text not null,                       -- it goes with the question
  recovery_id text not null,
  saw text not null check (saw in ('not_there', 'unclear')),
  action text not null,
  primary key (area_id, question_id),
  foreign key (area_id, question_id) references questions (area_id, id) on delete cascade,
  foreign key (area_id, recovery_id) references recoveries (area_id, id)
);
create index recovery_questions_recovery_idx on recovery_questions (area_id, recovery_id);

grant select, insert, update on installation to nexgile_agents;
grant select, insert, update on recoveries to nexgile_agents;
grant select, insert on recovery_questions to nexgile_agents;

alter table recoveries enable row level security;
alter table recoveries force row level security;
create policy one_area on recoveries
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
alter table recovery_questions enable row level security;
alter table recovery_questions force row level security;
create policy one_area on recovery_questions
  using (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*')
  with check (area_id = current_setting('agent_runtime.area_id', true) or current_setting('agent_runtime.area_id', true) = '*');
