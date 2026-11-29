-- 0002_idempotency: the stored first answers of create requests sent with an Idempotency-Key (PLT-13).
-- Global (see GLOBAL_TABLES.md): one row per (caller, key). platform-api's idempotency middleware reaches it only
-- through `Db.system('idempotency')`, and every statement names `principal_key`, so one caller never sees another's
-- rows. `request_hash` is SHA-256 of the route id, path parameters, query and body: a key reused on another
-- organisation's path, or with another body, never replays the first answer.
create table idempotency_keys (
  principal_key text not null check (length(principal_key) between 1 and 200),
  key text not null check (length(key) between 1 and 255),
  route_id text not null check (length(route_id) between 1 and 200),
  request_hash bytea not null check (length(request_hash) = 32),
  state text not null check (state in ('in_progress', 'done')),
  -- The attempt that owns an in_progress row; a retry takes over a row whose attempt started more than 60 s ago.
  attempt_id uuid not null,
  attempt_started_at timestamptz not null,
  response_status int check (response_status between 200 and 299),
  -- json, not jsonb: the replay sends the first answer byte for byte (jsonb would reorder its keys).
  response_body json,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (principal_key, key),
  check (state = 'in_progress' or response_status is not null)
);
create index idempotency_keys_expires_at_idx on idempotency_keys (expires_at);

-- Only the system role (Db.system('idempotency')) reads and writes it; the request role has no access at all.
revoke all on idempotency_keys from nexgile_app;
