-- PLT-11: usage metering, plans and quotas (docs/cloud/usage-and-quotas.md).
--
-- usage_events: one row per measured fact (insert only for the app role, unique per organisation and idempotency
--   key, so a retried producer counts once); `rollup_keys` are the usage_daily dimension keys it was added to, which
--   lets usage.reconcile recompute the rollups with one query.
-- usage_daily: the rollups the API reads (total under dimension_key '', and one row per rolled-up dimension). Each
--   insert adds to one of 16 slots chosen at random, so concurrent writers of one organisation do not queue on the
--   same row; readers sum the slots.
-- plans: global (GLOBAL_TABLES.md), read only for the app role; scripts/plans.ts writes through the system role.
-- org_plans: an organisation's plan and overrides; quotas.check locks it so two requests cannot take the last unit.
-- quota_notices: one row per organisation, period, limit and threshold (80, 100) whose warning went out; the 100 row
--   also holds when the grace level was passed and when its stop is due.

create table usage_events (
  id uuid primary key,
  org_id uuid not null references organizations(id),
  meter text not null check (meter ~ '^[a-z_]+(\.[a-z_]+)+$|^[a-z_]+$'),
  quantity bigint not null check (quantity >= 0),
  occurred_at timestamptz not null,
  workspace_id uuid,
  user_id uuid,
  dimensions jsonb not null default '{}',
  rollup_keys text[] not null default '{}',
  source text not null check (length(source) between 1 and 64),
  idempotency_key text not null check (length(idempotency_key) between 1 and 300),
  recorded_at timestamptz not null default now(),
  unique (org_id, idempotency_key)
);
create index usage_events_org_meter_occurred_idx on usage_events (org_id, meter, occurred_at);
-- Retention deletes rows older than 400 days across organisations.
create index usage_events_occurred_idx on usage_events (occurred_at);
alter table usage_events enable row level security;
alter table usage_events force row level security;
create policy org_isolation on usage_events
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
revoke update, delete, truncate on usage_events from nexgile_app;

create table usage_daily (
  org_id uuid not null references organizations(id),
  day date not null,
  meter text not null,
  dimension_key text not null default '' check (length(dimension_key) <= 300),
  slot smallint not null default 0 check (slot between 0 and 15),
  quantity bigint not null check (quantity >= 0),
  updated_at timestamptz not null default now(),
  primary key (org_id, day, meter, dimension_key, slot)
);
create index usage_daily_day_idx on usage_daily (day);
alter table usage_daily enable row level security;
alter table usage_daily force row level security;
create policy org_isolation on usage_daily
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table plans (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name text not null check (length(name) between 1 and 200),
  limits jsonb not null,
  features jsonb not null default '{}',
  created_at timestamptz not null default now(),
  archived_at timestamptz
);
revoke insert, update, delete, truncate on plans from nexgile_app;

-- The default plan: today's deployment defaults (the four limits PLATFORM_DEFAULT_* already set keep coming from those
-- settings for this plan; docs/cloud/usage-and-quotas.md). Every other key is null: no limit.
insert into plans (id, name, limits) values ('default', 'Default', '{
  "members.max": 50,
  "workspaces.max": 20,
  "runners.running.max": 3,
  "runner.seconds.monthly": null,
  "runner.resource_classes": null,
  "ai.cost_estimate_microusd.monthly": null,
  "specs.agent_jobs.daily": null,
  "storage.bytes.max": 10737418240,
  "api_tokens.service.max": 50,
  "quota.grace_percent": 10
}') on conflict (id) do nothing;

create table org_plans (
  org_id uuid primary key references organizations(id),
  plan_id text not null references plans(id),
  overrides jsonb not null default '{}',
  period_anchor_day int not null default 1 check (period_anchor_day between 1 and 28),
  assigned_by text not null check (length(assigned_by) between 1 and 200),
  assigned_at timestamptz not null default now()
);
alter table org_plans enable row level security;
alter table org_plans force row level security;
create policy org_isolation on org_plans
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);

create table quota_notices (
  org_id uuid not null references organizations(id),
  period_start date not null,
  limit_key text not null check (length(limit_key) <= 100),
  threshold int not null check (threshold in (80, 100)),
  sent_at timestamptz not null default now(),
  -- threshold 100 only: when use passed 100% plus quota.grace_percent (the final notice), and when the stop is due
  grace_notice_at timestamptz,
  stop_after timestamptz,
  primary key (org_id, period_start, limit_key, threshold)
);
create index quota_notices_stop_after_idx on quota_notices (stop_after) where stop_after is not null;
create index quota_notices_sent_idx on quota_notices (sent_at);
alter table quota_notices enable row level security;
alter table quota_notices force row level security;
create policy org_isolation on quota_notices
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
