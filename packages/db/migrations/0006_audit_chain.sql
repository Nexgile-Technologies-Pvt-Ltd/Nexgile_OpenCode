-- PLT-10: the tamper-evident hash chain of the audit log.
--
-- Every audit row belongs to one chain: its organisation's, or the platform chain (all zeros) for events without one.
-- The `audit.seal` job (apps/platform-api/src/audit/sealer.ts) gives each new row its place: `seq` (1, 2, … per
-- chain), the previous row's hash and its own hash = sha256(prev_hash + canonical line), and moves the chain's head.
-- `scripts/audit.ts verify` walks a chain from the genesis hash (or from its newest retention anchor) and reports the
-- first row that does not match. `audit.anchor` copies every head into `audit_anchors` (and the log) once a day.
--
-- Who may change what:
-- - nexgile_app (requests): INSERT and SELECT on audit_events, as before (UPDATE and DELETE stay revoked); SELECT only
--   on the two new tables, through row-level security on its organisation's chain.
-- - nexgile_system (`Db.system`): sets seq, prev_hash, hash and sealed_at once on an unsealed row, deletes rows older
--   than 90 days (retention), and owns the heads and anchors.
-- - The trigger audit_events_guard refuses, for every role: an UPDATE that changes any other column or touches a row
--   that is already sealed, and a DELETE of a row younger than 90 days.

alter table audit_events
  add column chain_id uuid,
  add column seq bigint,
  add column prev_hash text,
  add column hash text,
  add column sealed_at timestamptz;

-- Rows written before this migration (the migrator bypasses row-level security).
update audit_events set chain_id = coalesce(org_id, '00000000-0000-0000-0000-000000000000');
alter table audit_events alter column chain_id set not null;

-- The chain of a row is always its organisation's (or the platform chain): set on insert, whatever the writer sent,
-- so a release that does not know the column keeps writing valid rows.
create function audit_events_chain_id() returns trigger language plpgsql as $$
begin
  new.chain_id := coalesce(new.org_id, '00000000-0000-0000-0000-000000000000'::uuid);
  if new.seq is not null or new.prev_hash is not null or new.hash is not null or new.sealed_at is not null then
    raise exception 'audit_events: a new row cannot arrive sealed' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger audit_events_chain_id before insert on audit_events for each row execute function audit_events_chain_id();

create unique index audit_events_chain_seq_idx on audit_events (chain_id, seq) where seq is not null;
create index audit_events_unsealed_idx on audit_events (chain_id, occurred_at, id) where seq is null;

-- Sealed rows cannot change; the chain's columns are set once; nothing younger than 90 days is deleted.
create function audit_events_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.occurred_at > now() - interval '90 days' then
      raise exception 'audit_events_guard: rows younger than 90 days cannot be deleted' using errcode = 'insufficient_privilege';
    end if;
    return old;
  end if;
  if old.seq is not null then
    raise exception 'audit_events_guard: a sealed audit row cannot change' using errcode = 'insufficient_privilege';
  end if;
  if new.id is distinct from old.id or new.org_id is distinct from old.org_id or new.occurred_at is distinct from old.occurred_at
    or new.actor_type is distinct from old.actor_type or new.actor_id is distinct from old.actor_id or new.action is distinct from old.action
    or new.target_type is distinct from old.target_type or new.target_id is distinct from old.target_id or new.outcome is distinct from old.outcome
    or new.request_id is distinct from old.request_id or new.ip is distinct from old.ip or new.user_agent is distinct from old.user_agent
    or new.details is distinct from old.details or new.chain_id is distinct from old.chain_id then
    raise exception 'audit_events_guard: only seq, prev_hash, hash and sealed_at may be set, once' using errcode = 'insufficient_privilege';
  end if;
  if new.seq is null or new.prev_hash is null or new.hash is null or new.sealed_at is null then
    raise exception 'audit_events_guard: sealing sets seq, prev_hash, hash and sealed_at together' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger audit_events_guard before update or delete on audit_events for each row execute function audit_events_guard();

-- The system role seals (four columns) and deletes for retention; it may no longer change anything else.
revoke update on audit_events from nexgile_system;
grant update (seq, prev_hash, hash, sealed_at) on audit_events to nexgile_system;

-- The newest sealed position of each chain.
create table audit_chain_heads (
  chain_id uuid primary key,
  seq bigint not null,
  hash text not null,
  updated_at timestamptz not null default now()
);

-- Copies of chain heads: `daily` (audit.anchor, also logged) and `retention` (the last row a retention run deleted,
-- where verify starts).
create table audit_anchors (
  chain_id uuid not null,
  seq bigint not null,
  hash text not null,
  reason text not null check (reason in ('daily', 'retention')),
  anchored_at timestamptz not null default now(),
  primary key (chain_id, seq, reason)
);

alter table audit_chain_heads enable row level security;
alter table audit_chain_heads force row level security;
create policy chain_read on audit_chain_heads for select using (chain_id = nullif(current_setting('app.org_id', true), '')::uuid);
alter table audit_anchors enable row level security;
alter table audit_anchors force row level security;
create policy chain_read on audit_anchors for select using (chain_id = nullif(current_setting('app.org_id', true), '')::uuid);

revoke all on audit_chain_heads, audit_anchors from nexgile_app;
grant select on audit_chain_heads, audit_anchors to nexgile_app;
grant select, insert, update, delete on audit_chain_heads, audit_anchors to nexgile_system;
