-- CTL-9 (#2389): the customer's own key for its data (apps/platform-api/src/modules/customer-keys, docs/cloud/customer-keys.md).
--
-- org_customer_keys: the key in the customer's own cloud account under which an organisation's data keys lie, at most one for an organisation. settings: the
--   names that the cloud gave (a role, a key), no secret. state: named (it does nothing yet), moving_in, in_use, moving_out. The key changes its id with its
--   settings, so that org_keys always says under which one it lies. answered_at: when it last did what was asked of it; trouble: that it refuses, or does not
--   answer, and since when. stopped: the machines that were stopped when it was taken away, to be started again when it is given back. move: how far a
--   change-over is.
-- org_keys.customer_key_id: this data key was wrapped with the customer's key first, and with the platform's own around that. So neither of the two opens it
--   alone, and the platform's own key can change as before. Null: with the platform's own only.
-- object_seals: a file in the object storage that the platform encrypted itself, each with a key of its own, which is encrypted with the organisation's data key.
--   parts: how long each part is in which it came; null: it came in one. No foreign key to objects: an upload in parts has its key before it has its row.
-- organizations.key_locked_at: the customer took the key away, or it did not answer for too long. Nobody is let into the organisation until it is back.
--
-- They count only where the operator's switch cloud.customer_keys is on, or where a key is in use already; without a row nothing changes for anybody.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies.
-- Expand only: two new tables and two columns without a value.
create table org_customer_keys (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  settings jsonb not null check (jsonb_typeof(settings) = 'object' and settings ? 'cloud' and octet_length(settings::text) <= 8192),
  state text not null default 'named' check (state in ('named', 'moving_in', 'in_use', 'moving_out')),
  version int not null default 1 check (version >= 1),
  used_since timestamptz,
  checked_at timestamptz,
  checked jsonb check (octet_length(checked::text) <= 16384),
  answered_at timestamptz,
  trouble text check (trouble in ('refused', 'no_answer')),
  trouble_since timestamptz,
  trouble_said text check (length(trouble_said) <= 1000),
  stopped uuid[] not null default '{}' check (cardinality(stopped) <= 10000),
  move jsonb check (octet_length(move::text) <= 4096),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (org_id),
  unique (org_id, id),
  check ((trouble is null) = (trouble_since is null)),
  check ((state in ('moving_in', 'moving_out')) = (move is not null))
);
create index org_customer_keys_created_by_idx on org_customer_keys (created_by) where created_by is not null;
create index org_customer_keys_updated_by_idx on org_customer_keys (updated_by) where updated_by is not null;

create table object_seals (
  org_id uuid not null references organizations(id) on delete cascade,
  object_id uuid not null,
  key_encrypted bytea not null check (length(key_encrypted) between 33 and 200),
  parts bigint[] check (cardinality(parts) between 1 and 10000),
  created_at timestamptz not null,
  primary key (org_id, object_id)
);

do $$
declare t text;
begin
  foreach t in array array['org_customer_keys', 'object_seals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end $$;

alter table org_keys add column customer_key_id uuid;
alter table organizations add column key_locked_at timestamptz;
-- asked with each look for jobs and for emails, so the few that are locked are found without a look at all organisations
