-- OPS-14 (#475): the email list of subprocessor changes (apps/platform-api/src/legal/subprocessor-list.ts). People join
-- it from the subprocessors page (`/legal/subprocessors`) and get an email at least 30 days before Nexgile starts using
-- a new subprocessor, as the owner decided on #475.
--
-- Both tables are global (GLOBAL_TABLES.md): a subscriber belongs to no organisation and needs no account, and a notice
-- describes the platform. The request role has no grant on either; the public routes, the `legal.subprocessor_email`
-- job and `bun run admin subprocessors …` reach them through `Db.system('legal.subprocessor_list')`.
--
-- An address is listed once. It gets notices only after it confirmed (`confirmed_at`), through the link of the email
-- sent when it was entered; an entry left unconfirmed is deleted after 7 days (the daily
-- `legal.subprocessor_list_retention` job), and unsubscribing deletes the entry. `confirmation_sent_at` limits the
-- confirmation emails to one an hour per address. A notice is one row per provider and start date, so running the
-- command again sends nothing twice.

create table subprocessor_subscribers (
  id uuid primary key,
  email citext not null unique check (length(email) <= 254),
  created_at timestamptz not null,
  confirmation_sent_at timestamptz not null,
  confirmed_at timestamptz
);
-- The retention job deletes entries still unconfirmed after 7 days.
create index subprocessor_subscribers_pending_idx on subprocessor_subscribers (created_at) where confirmed_at is null;
revoke all on subprocessor_subscribers from nexgile_app;

create table subprocessor_notices (
  id uuid primary key,
  provider text not null check (length(provider) between 1 and 200),
  purpose text not null check (length(purpose) between 1 and 500),
  starts_on date not null,
  created_at timestamptz not null,
  created_by text not null check (length(created_by) between 1 and 320),
  recipients integer not null check (recipients >= 0),
  unique (provider, starts_on)
);
revoke all on subprocessor_notices from nexgile_app;
