-- EVR-1 (#2395): messages on a phone or a computer while the web app is closed (apps/platform-api/src/notifications/push,
-- docs/cloud/on-the-phone.md). Web push: the browser's push service (RFC 8030) gets a message that only the browser can read (RFC 8291).
--
-- 1. push_keys: the platform's own key pairs that name it to the push services (VAPID, RFC 8292), one for the whole platform. The private
--    key is wrapped with the master key, as those of signing_keys are. Two more secrets are derived from it: the one that seals what is
--    kept of a device, and the one that signs "it arrived". Global (GLOBAL_TABLES.md): only Db.system('push.keys') reaches it.
-- 2. push_devices: the browsers that a person allowed. A device belongs to the person across organisations and to one session: a session that
--    ended gets nothing. `sealed` holds the address at the push service and the browser's keys; whoever has them can send to the device. It is
--    gone once the device ended. A browser is one device, whoever signs in there: endpoint_hash is unique across rows that the policy hides.
-- 3. push_settings: when a person wants it quiet, and what a message shows. Minutes of the day, in their own time zone.
-- 4. push_messages: one message to one person about one notification, from its making until it is taken back. `group_key` is what it is about
--    (a thread, all finished ones): a newer one stands in its place on the device. payload: ids and short names, as in email_outbox; never what
--    an agent wrote. wait_id and answers: which question it asked, and how many answers it offered; answered: which of them the person chose.
-- 5. push_deliveries: that message on one device.
-- 6. notification_preferences takes the channel `push`, and a person's own transaction can make the jobs `push.refresh` and `push.held`.
--
-- Expand only: new tables, and a check that allows one value more.
create table push_keys (
  kid text primary key check (kid ~ '^[A-Za-z0-9_-]{43}$'),
  public_key text not null unique check (public_key ~ '^B[A-Za-z0-9_-]{86}$'),
  private_wrapped bytea not null check (length(private_wrapped) between 1 and 4096),
  iv bytea not null check (length(iv) <= 64),
  tag bytea not null check (length(tag) <= 64),
  kek_id text not null check (length(kek_id) between 1 and 256),
  created_at timestamptz not null,
  retired_at timestamptz
);
create unique index push_keys_current on push_keys ((true)) where retired_at is null;
revoke all on push_keys from nexgile_app;

create table push_devices (
  id uuid primary key,
  user_id uuid not null references users (id) on delete cascade,
  session_id uuid references user_sessions (id) on delete set null,
  kid text not null references push_keys (kid),
  endpoint_hash bytea not null unique check (length(endpoint_hash) = 32),
  sealed bytea check (length(sealed) between 30 and 4096),
  service text not null check (service in ('google', 'mozilla', 'microsoft', 'apple', 'test')),
  kind text not null check (kind in ('phone', 'tablet', 'computer')),
  system text not null check (system in ('android', 'ios', 'windows', 'macos', 'linux', 'chromeos', 'other')),
  browser text not null check (browser in ('chrome', 'edge', 'firefox', 'safari', 'samsung', 'opera', 'app', 'other')),
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  last_sent_at timestamptz,
  last_arrived_at timestamptz,
  -- How many went out since one arrived.
  unanswered integer not null default 0 check (unanswered >= 0),
  -- The person paused the notifications in this browser: until then it gets none.
  paused_until timestamptz,
  ended_at timestamptz,
  ended_why text check (ended_why in ('gone', 'unanswered', 'signed_out', 'key')),
  check ((ended_at is null) = (sealed is not null)),
  check ((ended_at is null) = (ended_why is null))
);
create index push_devices_user on push_devices (user_id, created_at);
create index push_devices_session on push_devices (session_id) where session_id is not null;
create index push_devices_kid on push_devices (kid);
create index push_devices_ended on push_devices (ended_at) where ended_at is not null;
alter table push_devices enable row level security;
alter table push_devices force row level security;
create policy user_isolation on push_devices
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on push_devices as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on push_devices as permissive for select to nexgile_backup using (true);

create table push_settings (
  user_id uuid primary key references users (id) on delete cascade,
  quiet boolean not null default false,
  quiet_from smallint not null default 1140 check (quiet_from between 0 and 1439),
  quiet_to smallint not null default 450 check (quiet_to between 0 and 1439),
  quiet_weekend boolean not null default false,
  time_zone text not null default 'UTC' check (time_zone ~ '^[A-Za-z][A-Za-z0-9_+/-]{0,63}$'),
  shows text not null default 'waits' check (shows in ('waits', 'line')),
  updated_at timestamptz not null default now()
);
alter table push_settings enable row level security;
alter table push_settings force row level security;
create policy user_isolation on push_settings
  using (user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on push_settings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on push_settings as permissive for select to nexgile_backup using (true);

create table push_messages (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  notification_id uuid,
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  kind text not null check (kind in ('waits', 'finished', 'budget', 'named')),
  group_key text not null check (length(group_key) between 1 and 300),
  dedupe_key text check (length(dedupe_key) <= 300),
  payload jsonb,
  status text not null default 'pending' check (status in ('pending', 'held', 'sent', 'dropped', 'closed')),
  why text check (length(why) <= 64),
  send_after timestamptz not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  closed_at timestamptz,
  wait_id text check (length(wait_id) <= 200),
  answers smallint check (answers between 1 and 2),
  answered smallint check (answered between 0 and 1),
  answered_at timestamptz,
  answer_state text check (answer_state in ('sending', 'taken', 'too_late', 'failed')),
  primary key (org_id, id),
  check ((answered is null) = (answered_at is null)),
  check ((answered is null) = (answer_state is null))
);
create unique index push_messages_dedupe on push_messages (org_id, user_id, dedupe_key) where dedupe_key is not null;
create index push_messages_open on push_messages (org_id, group_key, user_id) where status in ('pending', 'held', 'sent');
create index push_messages_user on push_messages (user_id, created_at);
create index push_messages_notification on push_messages (notification_id) where notification_id is not null;
create index push_messages_created on push_messages (created_at);
alter table push_messages enable row level security;
alter table push_messages force row level security;
create policy org_isolation on push_messages
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
-- The person's own, outside an organisation: what they read in the inbox closes its message.
create policy user_own on push_messages for select
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy platform_roles on push_messages as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on push_messages as permissive for select to nexgile_backup using (true);

create table push_deliveries (
  org_id uuid not null,
  message_id uuid not null,
  device_id uuid not null references push_devices (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts smallint not null default 0 check (attempts between 0 and 100),
  next_at timestamptz,
  sent_at timestamptz,
  arrived_at timestamptz,
  closed_at timestamptz,
  last_error text check (length(last_error) <= 200),
  primary key (org_id, message_id, device_id),
  foreign key (org_id, message_id) references push_messages (org_id, id) on delete cascade
);
create index push_deliveries_device on push_deliveries (device_id);
alter table push_deliveries enable row level security;
alter table push_deliveries force row level security;
create policy org_isolation on push_deliveries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on push_deliveries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on push_deliveries as permissive for select to nexgile_backup using (true);

-- What a person does outside an organisation (reading their inbox, other quiet hours) makes a job in the same transaction, as 0038 has it for an
-- export: an insert with `on conflict` must be able to see its own row.
create policy user_own_push_job on jobs for select
  using (org_id is null and nullif(current_setting('app.org_id', true), '') is null and kind in ('push.refresh', 'push.held')
    and payload->>'user_id' = nullif(current_setting('app.user_id', true), ''));

alter table notification_preferences drop constraint notification_preferences_channel_check;
alter table notification_preferences add constraint notification_preferences_channel_check check (channel in ('in_app', 'email', 'push')) not valid;
alter table notification_preferences validate constraint notification_preferences_channel_check;

-- Which of these people have a device that takes messages: whoever makes a notification does it in the organisation, where the devices of a person
-- cannot be seen. It says nothing else about them.
create function push_people(p_users uuid[]) returns setof uuid
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 10 as $$
  select distinct d.user_id from public.push_devices d where d.user_id = any (p_users) and d.ended_at is null
$$;
revoke all on function push_people(uuid[]) from public;
grant execute on function push_people(uuid[]) to nexgile_app, nexgile_system;
