-- RDY-8 (#2134): how often a hosted Runtime is there, seen from outside, and who of Nexgile may look inside (apps/platform-api/src/studio/hosted/watch,
-- docs/agents/hosted-runtime.md#uptime). It belongs to the Runtimes of 0572.
--
-- studio_hosted_looks: the raw measurements, kept for 13 months. One row for a Runtime, a place that measures, and an hour (UTC), with one letter for
--   each of its 60 minutes: `.` nobody measured; `u` everything answered; `n` everything answered, and the customer has taken the check package out;
--   `p` the page of sign-in did not answer, `h` the health, `c` the small run; `x` the place that measures was not in order itself, so it counts for
--   nothing. ms: how long the page took in that minute, in milliseconds. A letter that is written stays: the same report twice changes nothing.
--
-- studio_hosted_days: how many minutes of a day (UTC) counted as up and as down, and in how many of the good ones one place alone did not reach it (partly). Worked out anew from studio_hosted_looks and studio_hosted_windows in the
--   transaction of every change of these, so it is never anything else than what the calculator (scripts/hosted-uptime.py) gets from them.
--
-- studio_hosted_windows: times that count neither way, and that the page shows apart. kind: `planned` (announced at least 72 hours before), `asked` (the customer
--   changed the size) and `stopped` (it stood still because of the customer; until_at is empty while it does).
--
-- studio_hosted_breaks: from the first minute that counts as down until three good ones follow. minutes: how many counted. 0: a report that came late said that it was there after all. what: the letter of
--   the first minute. cause: what the service itself knows; cause_text and done_text: what a person of Nexgile writes for the customer. told: of which end of it people know.
--
-- studio_hosted_watch: one row for a Runtime. decided_until: all minutes before it are known, and the breaks are written down. used: what the Runtime takes, as it said
--   last, and used_told: of which limits the Owners know (80 or 100 percent). tell_…: the customer's own address for messages, an email address, an https address, or both; tell_secret_encrypted signs what is sent there.
--
-- studio_hosted_messages: what is sent to the https address, until it is taken or a day is over.
--
-- studio_hosted_doors: that somebody of Nexgile may look inside, for some hours. An Owner asks for it, and it is open only after an administrator of the Runtime says yes there: the Runtime itself decides,
--   and this row says what is known of it. person_name and person_email stand here because the person is no member. is_told: the Runtime knows that it ended. Every look stands in audit_events of the
--   organisation and in the record of the Runtime.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys starting with org_id. Expand only: seven new tables.
create table studio_hosted_looks (
  org_id uuid not null,
  hosted_id uuid not null,
  hour timestamptz not null check (extract(minute from hour) = 0 and extract(second from hour) = 0),
  place text not null check (place ~ '^[a-z][a-z0-9]{1,15}$'),
  results text not null check (results ~ '^[.unphcx]{60}$'),
  ms integer[] not null check (cardinality(ms) = 60),
  primary key (org_id, hosted_id, hour, place),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade
);
create index studio_hosted_looks_hour on studio_hosted_looks (hour);
alter table studio_hosted_looks enable row level security;
alter table studio_hosted_looks force row level security;
create policy org_isolation on studio_hosted_looks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_looks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_looks as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_looks as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_days (
  org_id uuid not null,
  hosted_id uuid not null,
  day date not null,
  up integer not null check (up between 0 and 1440),
  down integer not null check (down between 0 and 1440),
  partly integer not null check (partly between 0 and up),
  primary key (org_id, hosted_id, day),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check (up + down <= 1440)
);
alter table studio_hosted_days enable row level security;
alter table studio_hosted_days force row level security;
create policy org_isolation on studio_hosted_days
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_days as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_days as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_days as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_windows (
  org_id uuid not null,
  id uuid not null,
  hosted_id uuid not null,
  kind text not null check (kind in ('planned', 'asked', 'stopped')),
  from_at timestamptz not null,
  until_at timestamptz,
  note text not null default '' check (length(note) <= 500),
  made_at timestamptz not null,
  made_by uuid references users(id) on delete set null,
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check (until_at > from_at),
  check (until_at is not null or kind = 'stopped'),
  check (kind <> 'planned' or from_at >= made_at + interval '72 hours')
);
create index studio_hosted_windows_time on studio_hosted_windows (org_id, hosted_id, from_at);
create unique index studio_hosted_windows_open on studio_hosted_windows (org_id, hosted_id) where until_at is null;
create index studio_hosted_windows_made_by on studio_hosted_windows (made_by) where made_by is not null;
alter table studio_hosted_windows enable row level security;
alter table studio_hosted_windows force row level security;
create policy org_isolation on studio_hosted_windows
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_windows as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_windows as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_windows as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_breaks (
  org_id uuid not null,
  id uuid not null,
  hosted_id uuid not null,
  began_at timestamptz not null,
  ended_at timestamptz,
  minutes integer not null default 0 check (minutes >= 0),
  what text not null check (what in ('p', 'h', 'c')),
  places jsonb not null check (jsonb_typeof(places) = 'array' and octet_length(places::text) <= 1024),
  cause text check (cause ~ '^[a-z][a-z_]{0,59}$'),
  cause_text text check (length(cause_text) between 1 and 1000),
  done_text text check (length(done_text) between 1 and 2000),
  written_at timestamptz,
  told text check (told in ('began', 'ended')),
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check (ended_at >= began_at)
);
create index studio_hosted_breaks_time on studio_hosted_breaks (org_id, hosted_id, began_at desc);
create unique index studio_hosted_breaks_open on studio_hosted_breaks (org_id, hosted_id) where ended_at is null;
alter table studio_hosted_breaks enable row level security;
alter table studio_hosted_breaks force row level security;
create policy org_isolation on studio_hosted_breaks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_breaks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_breaks as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_breaks as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_watch (
  org_id uuid not null,
  hosted_id uuid not null,
  decided_until timestamptz,
  used jsonb check (jsonb_typeof(used) = 'object' and octet_length(used::text) <= 4096),
  used_at timestamptz,
  used_told jsonb not null default '{}' check (jsonb_typeof(used_told) = 'object' and octet_length(used_told::text) <= 1024),
  tell_email text check (length(tell_email) between 3 and 320),
  tell_url text check (length(tell_url) between 9 and 2000),
  tell_secret_encrypted bytea check (octet_length(tell_secret_encrypted) <= 4096),
  tell_by uuid references users(id) on delete set null,
  tell_at timestamptz,
  primary key (org_id, hosted_id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check ((tell_url is null) = (tell_secret_encrypted is null))
);
create index studio_hosted_watch_decided on studio_hosted_watch (decided_until);
create index studio_hosted_watch_tell_by on studio_hosted_watch (tell_by) where tell_by is not null;
alter table studio_hosted_watch enable row level security;
alter table studio_hosted_watch force row level security;
create policy org_isolation on studio_hosted_watch
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_watch as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_watch as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_watch as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_messages (
  org_id uuid not null,
  id uuid not null,
  hosted_id uuid not null,
  body jsonb not null check (jsonb_typeof(body) = 'object' and octet_length(body::text) <= 16384),
  made_at timestamptz not null,
  tries integer not null default 0 check (tries >= 0),
  next_at timestamptz,
  taken_at timestamptz,
  problem text check (length(problem) between 1 and 200),
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade
);
create index studio_hosted_messages_next on studio_hosted_messages (next_at) where next_at is not null;
create index studio_hosted_messages_hosted on studio_hosted_messages (org_id, hosted_id, made_at desc);
alter table studio_hosted_messages enable row level security;
alter table studio_hosted_messages force row level security;
create policy org_isolation on studio_hosted_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_messages as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_messages as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_doors (
  org_id uuid not null,
  id uuid not null,
  hosted_id uuid not null,
  person_id uuid references users(id) on delete set null,
  person_name text not null check (length(person_name) between 1 and 200),
  person_email text not null check (length(person_email) between 3 and 320),
  reason text not null check (length(reason) between 1 and 500),
  with_texts boolean not null,
  areas jsonb not null check (jsonb_typeof(areas) = 'array' and octet_length(areas::text) <= 16384),
  hours integer not null check (hours between 1 and 8),
  state text not null default 'asked' check (state in ('asked', 'open', 'ended')),
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  opened_at timestamptz,
  open_until timestamptz,
  ended_at timestamptz,
  ended_why text check (ended_why in ('owner', 'administrator', 'refused', 'time', 'left', 'unanswered', 'person', 'runtime')),
  is_told boolean not null default false,
  looks integer not null default 0 check (looks >= 0),
  looked_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check ((state = 'ended') = (ended_at is not null and ended_why is not null)),
  check (state <> 'open' or open_until is not null)
);
create index studio_hosted_doors_hosted on studio_hosted_doors (org_id, hosted_id, asked_at desc);
create index studio_hosted_doors_person on studio_hosted_doors (person_id) where person_id is not null;
create index studio_hosted_doors_asked_by on studio_hosted_doors (asked_by) where asked_by is not null;
create index studio_hosted_doors_live on studio_hosted_doors (state) where state <> 'ended';
alter table studio_hosted_doors enable row level security;
alter table studio_hosted_doors force row level security;
create policy org_isolation on studio_hosted_doors
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_doors as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_doors as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_doors as restrictive for select to nexgile_app using ((select public.guest_open()));
