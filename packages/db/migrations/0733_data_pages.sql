-- WIS-5 (#2367): answers that people keep, and questions that are asked by the clock (docs/cloud/data-questions.md).
--
-- data_pages: one answer that somebody kept. statement and check_statement: the question and its second way of counting. look: what was said about the rows (unit, which
--   column has the number), of which each new answer is made. note_ids: the notes that were used, so that their words and their writers are those of today.
--   opens_with: again (asked with the rights of whoever opens it) or kept (the numbers of kept_at). kept: the numbers themselves, at most 500 rows of what the answer
--   shows. kept_rules: a digest of both statements as they went to the database, with what was hidden then: when that changes, the kept numbers are shown to nobody.
-- data_schedules: one person's order to ask a page by the clock. It is asked with the rights of person_id, always. days (1 is Monday) or month_day, at minute of the day in
--   time_zone. goes_to: me (in the app and by email), chat (this person's own chat with the bot of program_id) or channel (room_id). when_away: later or left_out, for a
--   database that does not answer. paused: why it does not go on, by the person or because it cannot. next_at: null while it is paused.
-- data_schedule_runs: one time that was due, once for each (schedule_id, due_at), so that nothing is said twice. question_id, check_question_id: of the try that goes on now, or
--   of the last one. held_by, held_until: which worker has it. told_away_at: the person was told that the answer comes later. Kept for 180 days.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id.
-- A page goes with its connection, and its orders with it. Expand only: new tables that the release before this one does not know.
create table data_pages (
  org_id uuid not null,
  id uuid not null,
  connection_id uuid not null,
  title text not null check (char_length(title) between 1 and 120),
  statement text not null check (char_length(statement) between 1 and 50000),
  check_statement text check (char_length(check_statement) between 1 and 50000),
  look jsonb not null check (jsonb_typeof(look) = 'object'),
  note_ids uuid[] not null default '{}' check (cardinality(note_ids) <= 20),
  opens_with text not null check (opens_with in ('again', 'kept')),
  kept jsonb not null check (jsonb_typeof(kept) = 'object'),
  kept_rules text not null check (char_length(kept_rules) = 64),
  kept_at timestamptz not null,
  created_by uuid references users (id) on delete set null,
  workspace_id uuid references workspaces (id) on delete set null,
  session_id text check (char_length(session_id) between 1 and 200),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, connection_id) references data_connections (org_id, id) on delete cascade
);
create index data_pages_connection_idx on data_pages (org_id, connection_id, id desc);
create index data_pages_created_by_idx on data_pages (created_by) where created_by is not null;
create index data_pages_workspace_idx on data_pages (workspace_id) where workspace_id is not null;

create table data_schedules (
  org_id uuid not null,
  id uuid not null,
  page_id uuid not null,
  person_id uuid not null references users (id) on delete cascade,
  days smallint[] check (cardinality(days) between 1 and 7 and days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  month_day smallint check (month_day between 1 and 28),
  minute smallint not null check (minute between 0 and 1439),
  time_zone text not null check (char_length(time_zone) between 1 and 100),
  goes_to text not null check (goes_to in ('me', 'chat', 'channel')),
  program_id uuid,
  room_id uuid,
  when_away text not null check (when_away in ('later', 'left_out')),
  paused text check (paused in ('person', 'no_right', 'no_place')),
  next_at timestamptz,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, page_id) references data_pages (org_id, id) on delete cascade,
  foreign key (org_id, program_id) references cowork_chat_programs (org_id, id) on delete set null (program_id),
  foreign key (org_id, room_id) references cowork_chat_rooms (org_id, id) on delete set null (room_id),
  check ((days is null) <> (month_day is null)),
  check (goes_to = 'chat' or program_id is null),
  check (goes_to = 'channel' or room_id is null),
  check ((paused is null) = (next_at is not null))
);
create index data_schedules_page_idx on data_schedules (org_id, page_id, person_id);
create index data_schedules_person_idx on data_schedules (person_id);
create index data_schedules_program_idx on data_schedules (org_id, program_id) where program_id is not null;
create index data_schedules_room_idx on data_schedules (org_id, room_id) where room_id is not null;
create index data_schedules_due_idx on data_schedules (next_at) where next_at is not null;

create table data_schedule_runs (
  org_id uuid not null,
  id uuid not null,
  schedule_id uuid not null,
  due_at timestamptz not null,
  state text not null check (state in ('waiting', 'sent', 'left_out', 'failed')),
  reason text check (char_length(reason) between 1 and 40),
  message text check (char_length(message) <= 2000),
  tries integer not null default 0 check (tries >= 0),
  question_id uuid,
  check_question_id uuid,
  held_by text check (char_length(held_by) between 1 and 100),
  held_until timestamptz,
  next_try_at timestamptz,
  told_away_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null,
  primary key (org_id, id),
  foreign key (org_id, schedule_id) references data_schedules (org_id, id) on delete cascade,
  check ((state = 'waiting') = (next_try_at is not null)),
  check ((state = 'waiting') = (ended_at is null))
);
create unique index data_schedule_runs_once_idx on data_schedule_runs (org_id, schedule_id, due_at);
create index data_schedule_runs_waiting_idx on data_schedule_runs (next_try_at) where state = 'waiting';
create index data_schedule_runs_created_idx on data_schedule_runs (created_at);

alter table data_pages enable row level security;
alter table data_pages force row level security;
create policy org_isolation on data_pages using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_pages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_pages as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_pages as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table data_schedules enable row level security;
alter table data_schedules force row level security;
create policy org_isolation on data_schedules using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_schedules as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_schedules as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_schedules as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table data_schedule_runs enable row level security;
alter table data_schedule_runs force row level security;
create policy org_isolation on data_schedule_runs using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on data_schedule_runs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on data_schedule_runs as permissive for select to nexgile_backup using (true);
create policy guest_limit on data_schedule_runs as restrictive for select to nexgile_app using ((select public.guest_open()));
