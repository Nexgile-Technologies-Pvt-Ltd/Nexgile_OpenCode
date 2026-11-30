-- PLT-12 M1: notifications (apps/platform-api/src/notifications). Every product sends through `Notifier`, which writes
-- these rows in the same transaction as its event, so a rolled-back change notifies nobody.
--
-- `notifications`: one in-app notification of one person in one organisation. The producer inserts them inside the
-- organisation's `withOrg` (the org_isolation policy); the person reads and marks theirs through `withUser` (the
-- user_own policy, outside any organisation's scope), joined with `memberships` so leaving an organisation hides its
-- notifications. `actor_name` is the actor's display name when the notification was made. `dedupe_key` is unique per
-- person, so a retried producer notifies nobody twice.
--
-- `notification_preferences`: a person's switch per type and channel, for one organisation or (org_id null) for every
-- organisation. The person reads and writes theirs through `withUser`; an organisation's transaction reads its members'
-- rows (its own through org_isolation, their global ones through member_global_read) to decide whom to notify.
--
-- `email_outbox`: emails to send (the `email.send` job of M2 claims and updates them through `Db.system('email.send')`).
-- The request role may only insert and read its organisation's rows. A sensitive email (an invitation, whose link
-- carries the token) keeps its data encrypted with the organisation's key (`data_encrypted`: key version, IV, tag and
-- ciphertext, AAD `email-outbox:<id>`) and `data` null.
--
-- `email_suppressions`: addresses that never get email again (unsubscribed from everything, bounced, complained), by
-- the SHA-256 of the lower-cased address. Global; the request role has no grant.

create table notifications (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  user_id uuid not null references users(id),
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  payload jsonb not null,
  resource_type text check (length(resource_type) <= 64),
  resource_id text check (length(resource_id) <= 200),
  actor_id uuid,
  actor_name text check (length(actor_name) <= 200),
  dedupe_key text check (length(dedupe_key) <= 300),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  archived_at timestamptz,
  constraint notifications_user_dedupe_key unique (user_id, dedupe_key)
);
create index notifications_user_org_created_idx on notifications (user_id, org_id, created_at desc, id desc) where archived_at is null;
create index notifications_org_created_idx on notifications (org_id, created_at);
-- Retention: notifications are deleted after 90 days (M2).
create index notifications_created_idx on notifications (created_at);
alter table notifications enable row level security;
alter table notifications force row level security;
create policy org_isolation on notifications
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on notifications
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);

create table notification_preferences (
  user_id uuid not null references users(id),
  org_id uuid references organizations(id),
  type text not null check (type ~ '^[a-z_]+(\.[a-z_]+)+$'),
  channel text not null check (channel in ('in_app', 'email')),
  enabled boolean not null,
  updated_at timestamptz not null default now()
);
create unique index notification_preferences_key on notification_preferences
  (user_id, coalesce(org_id, '00000000-0000-0000-0000-000000000000'::uuid), type, channel);
create index notification_preferences_org_idx on notification_preferences (org_id) where org_id is not null;
alter table notification_preferences enable row level security;
alter table notification_preferences force row level security;
create policy org_isolation on notification_preferences
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy user_own on notification_preferences
  using (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (nullif(current_setting('app.org_id', true), '') is null and user_id = nullif(current_setting('app.user_id', true), '')::uuid);
create policy member_global_read on notification_preferences for select
  using (org_id is null and exists (
    select 1 from memberships m
    where m.user_id = notification_preferences.user_id and m.org_id = nullif(current_setting('app.org_id', true), '')::uuid));

create table email_outbox (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  user_id uuid references users(id),
  to_address citext not null check (length(to_address) <= 320),
  template text not null check (template ~ '^[a-z_]+(\.[a-z_]+)+$'),
  data jsonb,
  data_encrypted bytea,
  notification_ids uuid[] not null default '{}',
  dedupe_key text check (length(dedupe_key) <= 300),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'suppressed', 'cancelled')),
  send_after timestamptz not null default now(),
  attempts int not null default 0,
  provider_message_id text check (length(provider_message_id) <= 500),
  last_error text check (length(last_error) <= 2000),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  -- Sent in a digest: batched types, and emails over a person's hourly limit.
  digest boolean not null default false,
  -- While `sending`: the lease of the worker that claimed it; an expired lease is claimed again (same idempotency key).
  locked_until timestamptz,
  -- For a row sent inside another row's digest: that row's id.
  sent_with uuid,
  constraint email_outbox_data_once check (data is null or data_encrypted is null)
);
create index email_outbox_status_send_after_idx on email_outbox (status, send_after);
-- A retried producer queues one email per address and dedupe key (also when the person has in-app off).
create unique index email_outbox_dedupe_idx on email_outbox (org_id, to_address, template, dedupe_key) where dedupe_key is not null;
create index email_outbox_org_created_idx on email_outbox (org_id, created_at);
-- The hourly limits per person and per organisation count the emails sent (a digest is one).
create index email_outbox_user_sent_idx on email_outbox (user_id, sent_at) where status = 'sent' and sent_with is null;
create index email_outbox_org_sent_idx on email_outbox (org_id, sent_at) where status = 'sent' and sent_with is null;
-- PLATFORM_EMAIL_MAX_PER_MINUTE counts every email sent in the last minute.
create index email_outbox_sent_idx on email_outbox (sent_at) where status = 'sent' and sent_with is null;
-- A digest collects a person's pending batched rows in one organisation.
create index email_outbox_digest_idx on email_outbox (user_id, org_id) where status = 'pending' and digest;
-- A bounce or complaint the provider reports names its message id.
create index email_outbox_provider_message_idx on email_outbox (provider_message_id) where provider_message_id is not null;
-- At most 3 invitation emails to one address a day.
create index email_outbox_invitation_idx on email_outbox (to_address, created_at) where template = 'invitation.received';
-- Retention: finished rows after 30 days, and the data of rows left unsent after 7 days.
create index email_outbox_finished_idx on email_outbox (created_at) where status in ('sent', 'failed', 'suppressed', 'cancelled');
create index email_outbox_data_idx on email_outbox (created_at) where data is not null or data_encrypted is not null;
alter table email_outbox enable row level security;
alter table email_outbox force row level security;
create policy org_isolation on email_outbox
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
revoke update, delete, truncate on email_outbox from nexgile_app;

create table email_suppressions (
  address_hash bytea primary key check (length(address_hash) = 32),
  reason text not null check (reason in ('unsubscribed_all', 'bounce', 'complaint')),
  created_at timestamptz not null default now()
);
revoke all on email_suppressions from nexgile_app;
