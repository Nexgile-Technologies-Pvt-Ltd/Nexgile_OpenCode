-- USE-6 (#2470): numbers of the company map that somebody watches (apps/platform-api/src/company-map/watched-numbers, docs/cloud/company-map-watched-numbers.md).
--
-- company_map_number_watches: one person's order to look at a number by the clock. It is asked with the rights of person_id, always.
--   days: over how many days the value is (null: over everything). rule, rule_limit: when it says something; the limit is a value, or for 'changes' a percentage. least_rows: only where so many rows
--   lie behind the value. twice: only after two looks in a row. quiet_days: for so many days after it was told nothing more is said.
--   hourly, week_days (1 is Monday) or month_day: when it is looked at, at minute of the day in time_zone (of an hourly one only the minutes count).
--   meaning: a digest of what the number, and everything that it rests on, meant when its limit was set. With another one it waits until somebody has looked at the limit (CMP-7).
--   in_a_row: at so many looks in a row it was so. is_told: what was told last has been so at every look since. last_value: that of the last look with an answer, the only value that is needed later. told_due: when the look was due that was told last.
--   answered_at: when a look last had an answer. blind_at: whoever made it was told that no answer comes. paused: why it does not go on. next_at: null while it is paused.
-- company_map_number_hears: who hears it besides the person whose watch it is: another person, or a channel of a chat program. Tasks that start by it stand in cowork_task_starts (source_id).
-- company_map_number_looks: one time that was due, once for each (watch_id, due_at), so that nothing is said twice. value, before: two values of a number, and no row of a source. held_by, held_until: which
--   worker has it. Kept for 180 days.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A watch goes with its person's place in the organisation, and everything of it goes with the watch. Expand only: new tables that the release before this one does not know.
create table company_map_number_watches (
  org_id uuid not null,
  id uuid not null,
  person_id uuid not null,
  number_id text not null check (char_length(number_id) between 1 and 200),
  days smallint check (days between 1 and 366),
  rule text not null check (rule in ('under', 'over', 'changes', 'no_value')),
  rule_limit text check (char_length(rule_limit) between 1 and 40),
  least_rows integer check (least_rows >= 1),
  twice boolean not null,
  quiet_days smallint not null check (quiet_days between 1 and 366),
  hourly boolean not null,
  week_days smallint[] check (cardinality(week_days) between 1 and 7 and week_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  month_day smallint check (month_day between 1 and 28),
  minute smallint not null check (minute between 0 and 1439),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  tells_me boolean not null,
  meaning text not null check (char_length(meaning) = 64),
  in_a_row integer not null default 0 check (in_a_row >= 0),
  is_told boolean not null default false,
  last_value text check (char_length(last_value) <= 400),
  told_due timestamptz,
  told_at timestamptz,
  answered_at timestamptz,
  blind_at timestamptz,
  paused text check (paused ~ '^[a-z][a-z_]{0,31}$'),
  next_at timestamptz,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, person_id) references memberships (org_id, user_id) on delete cascade,
  check ((rule = 'no_value') = (rule_limit is null)),
  check (hourly::int + (week_days is not null)::int + (month_day is not null)::int = 1),
  check ((paused is null) = (next_at is not null)),
  check ((told_due is null) = (told_at is null))
);
create index company_map_number_watches_person_idx on company_map_number_watches (org_id, person_id);
create index company_map_number_watches_number_idx on company_map_number_watches (org_id, number_id);
create index company_map_number_watches_due_idx on company_map_number_watches (next_at) where next_at is not null;

create table company_map_number_hears (
  org_id uuid not null,
  id uuid not null,
  watch_id uuid not null,
  user_id uuid,
  room_id uuid,
  primary key (org_id, id),
  foreign key (org_id, watch_id) references company_map_number_watches (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, room_id) references cowork_chat_rooms (org_id, id) on delete cascade,
  check ((user_id is null) <> (room_id is null))
);
create unique index company_map_number_hears_user_idx on company_map_number_hears (org_id, watch_id, user_id) where user_id is not null;
create unique index company_map_number_hears_room_idx on company_map_number_hears (org_id, watch_id, room_id) where room_id is not null;
create index company_map_number_hears_users_idx on company_map_number_hears (org_id, user_id) where user_id is not null;
create index company_map_number_hears_rooms_idx on company_map_number_hears (org_id, room_id) where room_id is not null;

create table company_map_number_looks (
  org_id uuid not null,
  id uuid not null,
  watch_id uuid not null,
  due_at timestamptz not null,
  state text not null check (state ~ '^[a-z][a-z_]{0,31}$'),
  from_day date,
  to_day date,
  value text check (char_length(value) <= 400),
  before text check (char_length(before) <= 400),
  behind bigint check (behind >= 0),
  sources jsonb not null default '[]' check (jsonb_typeof(sources) = 'array' and octet_length(sources::text) <= 65536),
  message text check (char_length(message) <= 2000),
  tries integer not null default 0 check (tries >= 0),
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, watch_id) references company_map_number_watches (org_id, id) on delete cascade,
  check ((from_day is null) = (to_day is null)),
  check ((state = 'waiting') = (next_try_at is not null)),
  check ((state = 'waiting') = (ended_at is null))
);
create unique index company_map_number_looks_once_idx on company_map_number_looks (org_id, watch_id, due_at);
create index company_map_number_looks_waiting_idx on company_map_number_looks (next_try_at) where state = 'waiting';
create index company_map_number_looks_created_idx on company_map_number_looks (created_at);

alter table company_map_number_watches enable row level security;
alter table company_map_number_watches force row level security;
create policy org_isolation on company_map_number_watches using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_number_watches as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_number_watches as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_number_watches as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_map_number_hears enable row level security;
alter table company_map_number_hears force row level security;
create policy org_isolation on company_map_number_hears using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_number_hears as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_number_hears as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_number_hears as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table company_map_number_looks enable row level security;
alter table company_map_number_looks force row level security;
create policy org_isolation on company_map_number_looks using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on company_map_number_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on company_map_number_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on company_map_number_looks as restrictive for select to nexgile_app using ((select public.guest_open()));
