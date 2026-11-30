-- PLT-16: billing behind a provider interface (docs/cloud/billing.md).
--
-- billing_customers: an organisation's customer at the billing provider (one per organisation), with the address
--   invoices go to. The organisation of a webhook event is found only through `customer_ref`.
-- billing_subscriptions: the provider's subscriptions, as their last applied event left them. `last_event_at` is the
--   provider's time of that event: an older event never overwrites a newer state. `past_due_since` starts the grace
--   period; `grace_reminded_at` and `downgraded_at` let the `billing.grace` job act once.
-- billing_webhook_events: global (GLOBAL_TABLES.md): an event arrives before its organisation is known. One row per
--   provider event id, so a repeated delivery is acknowledged and applied once. `event` holds the normalised event
--   (references, statuses, times and amounts; never the raw body or card data) for the `billing.apply` job and
--   `scripts/billing.ts replay`; rows are deleted after 90 days. Reached only through `Db.system('billing.webhook')`
--   and `Db.system('billing.sweep')`; the request role has no grant.
-- billing_usage_reports: one row per organisation, meter and day sent to the provider (`billing.report_usage`), so a
--   day is reported once however often the job runs.

create table billing_customers (
  org_id uuid primary key references organizations(id),
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  customer_ref text not null check (length(customer_ref) between 1 and 200),
  billing_email citext not null check (length(billing_email) <= 254),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, customer_ref)
);
alter table billing_customers enable row level security;
alter table billing_customers force row level security;
create policy org_isolation on billing_customers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table billing_subscriptions (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  subscription_ref text not null check (length(subscription_ref) between 1 and 200),
  customer_ref text not null check (length(customer_ref) between 1 and 200),
  price_ref text not null check (length(price_ref) between 1 and 200),
  plan_id text not null references plans(id),
  status text not null check (status in ('trialing', 'active', 'past_due', 'canceled', 'incomplete')),
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null,
  past_due_since timestamptz,
  grace_reminded_at timestamptz,
  downgraded_at timestamptz,
  last_event_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, subscription_ref),
  check ((status = 'past_due') = (past_due_since is not null))
);
create index billing_subscriptions_org_id_idx on billing_subscriptions (org_id);
-- the billing.grace job: subscriptions in their grace period, and ended ones not yet downgraded
create index billing_subscriptions_due_idx on billing_subscriptions (status) where downgraded_at is null and status in ('past_due', 'canceled', 'active', 'trialing');
alter table billing_subscriptions enable row level security;
alter table billing_subscriptions force row level security;
create policy org_isolation on billing_subscriptions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table billing_webhook_events (
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  event_id text not null check (length(event_id) between 1 and 200),
  type text not null check (type in ('subscription.updated', 'invoice.paid', 'invoice.payment_failed', 'customer.deleted')),
  -- the provider's time of the event
  occurred_at timestamptz not null,
  -- the normalised event (docs/cloud/billing.md); never the raw body
  event jsonb not null,
  -- the organisation found through billing_customers.customer_ref, once the event is applied (not `org_id`: the
  -- table is global, and nothing is reached through this column without the system task)
  resolved_org_id uuid,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  status text not null default 'queued' check (status in ('queued', 'processed', 'ignored', 'failed')),
  -- the error name and a message of at most 2,000 characters, redacted; never the body
  error text check (length(error) <= 2000),
  primary key (provider, event_id)
);
create index billing_webhook_events_resolved_org_idx on billing_webhook_events (resolved_org_id, received_at desc) where resolved_org_id is not null;
create index billing_webhook_events_received_idx on billing_webhook_events (received_at);
revoke all on billing_webhook_events from nexgile_app;

create table billing_usage_reports (
  org_id uuid not null references organizations(id),
  meter text not null check (length(meter) between 1 and 100),
  day date not null,
  subscription_ref text not null check (length(subscription_ref) between 1 and 200),
  quantity bigint not null check (quantity >= 0),
  reported_at timestamptz not null default now(),
  primary key (org_id, meter, day)
);
create index billing_usage_reports_reported_idx on billing_usage_reports (reported_at);
alter table billing_usage_reports enable row level security;
alter table billing_usage_reports force row level security;
create policy org_isolation on billing_usage_reports
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
