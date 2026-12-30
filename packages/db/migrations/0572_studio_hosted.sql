-- RDY-6 (#2132): a Runtime for real work that Nexgile runs (apps/platform-api/src/studio/hosted/real, docs/agents/hosted-runtime.md). It is another kind
-- than the trial of 0521 and shares no table with it: a trial never becomes one by a setting.
--
-- studio_hosted: one Runtime of an organisation, from the order to its end. The row is written before anything is made outside, and names everything by its
-- own id, so whatever a crash leaves behind is found and taken away. An organisation has one that did not end.
--   label: the first part of its address below that of its region; made up. region: a region of the settings (STUDIO_HOSTED_REGIONS), chosen once.
--   state: `making` until it works for the first time, `ready`, `changing` (it gets a new machine, and whoever comes waits), `stopped` (stopped_why),
--   `leaving` (it does not work any more, and its export is made), `ending` and `ended`.
--   size: the one that the customer wants; machine_size: that of the machine of now. image: what it runs, by digest; a newer one of the installation is not taken by itself.
--   edits: counts the changes that people made, so that two at once do not overwrite each other. generation: counts everything that the machine has to
--   hear; told: the one that it works with; asked, asked_at: the one that it was told last, and when, because it takes a while until it works with it. machine_id, machine_ref, machine_url: the machine of now, as in studio_trials.
--   door_encrypted: what the door and the machine say to each other, new with each machine, with the organisation's key.
--   secrets_encrypted: the seed of the database's logins, the keys of the Runtime, the key of its bucket, the secret of the sign-in service and the secrets of
--   the customer's settings, in one value with the organisation's key; with key_kind `own`, inside of that also with the customer's own key (key_provider, key_id).
--   list_hash: the SHA-256 of what the gateway shows when it asks for the addresses that are allowed. trusted: the public keys whose releases it takes: those that
--   the organisation has until the first release works. A later one is confirmed by two people in the Runtime itself, as in every other one.
--   sign_in: the sign-in service, without its secret. settings: the customer's part of the settings file; secret_names: the names of the secrets in it.
--   machine_at … release_at: the steps, when each was done. refused: what the Runtime said about settings that it could not begin with, and
--   refused_settings those settings: the row has those of before again, which work.
--   key_away_at: since when the customer's own key does not answer.
--   leave_asked_at, leave_asked_by, export_id, export_at, export_bytes, export_files, export_sha256, delete_at: the end, with the export before it.
--   proof: what was deleted, when, and when the place said that it is not there any more: kinds and times, no name and no text.
--
-- studio_hosted_addresses: what the customer allows it to reach, beside what it needs itself.
--
-- studio_hosted_domains: an own name of the customer for it, with its certificate. One at a time. state: `waiting` until the name leads to us, `certificate`,
--   `ready`, `used`. certificate: the chain; key_encrypted: its key, and account_encrypted that of its account at the authority, with the organisation's key.
--   A name that leads to us belongs to one alone.
--
-- studio_hosted_challenges: what an authority of certificates asks for below a name (RFC 8555, http-01). Any program that answers for the region gives it.
--
-- studio_hosted_open(region): how many there are in the whole installation, for the limit of the region. A request of an organisation cannot count them itself.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys
-- starting with org_id. Expand only: four new tables and a function.
create table studio_hosted (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  label text not null check (label ~ '^[a-z0-9]{20}$'),
  region text not null check (region ~ '^[a-z][a-z0-9]{1,15}$'),
  state text not null default 'making' check (state in ('making', 'ready', 'changing', 'stopped', 'leaving', 'ending', 'ended')),
  stopped_why text check (stopped_why in ('key_away', 'shut')),
  size text not null check (size in ('small', 'medium')),
  image text not null check (length(image) <= 500),
  ordered_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  edits integer not null default 0 check (edits >= 0),
  generation integer not null default 1 check (generation >= 1),
  told integer not null default 0 check (told >= 0),
  asked integer not null default 0 check (asked >= 0),
  asked_at timestamptz,
  machine_id uuid,
  machine_ref text check (length(machine_ref) between 1 and 200),
  machine_url text check (length(machine_url) between 1 and 500),
  machine_size text check (machine_size in ('small', 'medium')),
  machine_since timestamptz,
  door_encrypted bytea check (octet_length(door_encrypted) <= 4096),
  secrets_encrypted bytea check (octet_length(secrets_encrypted) <= 4194304),
  list_hash bytea check (octet_length(list_hash) = 32),
  trusted jsonb not null default '[]' check (jsonb_typeof(trusted) = 'array' and octet_length(trusted::text) <= 262144),
  key_kind text not null default 'ours' check (key_kind in ('ours', 'own')),
  key_provider text check (key_provider in ('aws-kms', 'gcp-kms', 'azure-key-vault', 'oci-vault')),
  key_id text check (length(key_id) between 1 and 500),
  key_at timestamptz not null,
  key_away_at timestamptz,
  key_looked_at timestamptz,
  sign_in jsonb check (jsonb_typeof(sign_in) = 'object' and octet_length(sign_in::text) <= 16384),
  settings text not null check (octet_length(settings) <= 1048576),
  secret_names jsonb not null default '[]' check (jsonb_typeof(secret_names) = 'array' and octet_length(secret_names::text) <= 65536),
  refused jsonb not null default '[]' check (jsonb_typeof(refused) = 'array' and octet_length(refused::text) <= 262144),
  refused_settings text check (octet_length(refused_settings) <= 1048576),
  runtime_id uuid,
  runtime_version text check (length(runtime_version) between 1 and 60),
  bucket_at timestamptz,
  machine_at timestamptz,
  database_at timestamptz,
  keys_at timestamptz,
  sign_in_at timestamptz,
  connected_at timestamptz,
  administrator_at timestamptz,
  release_at timestamptz,
  ready_at timestamptz,
  state_at timestamptz not null,
  tries integer not null default 0 check (tries >= 0),
  next_at timestamptz,
  held_by uuid,
  held_until timestamptz,
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  told_problem_at timestamptz,
  leave_asked_at timestamptz,
  leave_asked_by uuid references users(id) on delete set null,
  export_id uuid,
  export_at timestamptz,
  export_bytes bigint check (export_bytes >= 0),
  export_files integer check (export_files >= 0),
  export_sha256 text check (export_sha256 ~ '^[0-9a-f]{64}$'),
  delete_at timestamptz,
  ended_at timestamptz,
  ended_why text check (ended_why in ('asked', 'over', 'organization')),
  ended_by uuid references users(id) on delete set null,
  proof jsonb check (jsonb_typeof(proof) = 'object' and octet_length(proof::text) <= 65536),
  primary key (org_id, id),
  foreign key (org_id, runtime_id) references studio_runtimes (org_id, id) on delete set null (runtime_id),
  check ((held_by is null) = (held_until is null)),
  check ((state = 'stopped') = (stopped_why is not null)),
  check ((key_kind = 'own') = (key_provider is not null and key_id is not null)),
  check (state = 'ended' or next_at is not null),
  check ((state = 'ended') = (ended_at is not null)),
  check ((state in ('ending', 'ended')) = (ended_why is not null)),
  check (state <> 'ended' or (machine_id is null and door_encrypted is null and secrets_encrypted is null and list_hash is null and proof is not null))
);
-- A request names one by its address, before its organisation is known.
create unique index studio_hosted_label on studio_hosted (label);
create unique index studio_hosted_id on studio_hosted (id);
create unique index studio_hosted_list on studio_hosted (list_hash) where list_hash is not null;
-- One at a time.
create unique index studio_hosted_open on studio_hosted (org_id) where state <> 'ended';
create index studio_hosted_next on studio_hosted (next_at) where next_at is not null;
create index studio_hosted_region on studio_hosted (region) where state <> 'ended';
create index studio_hosted_runtime on studio_hosted (org_id, runtime_id) where runtime_id is not null;
create index studio_hosted_ordered_by on studio_hosted (ordered_by) where ordered_by is not null;
create index studio_hosted_leave_asked_by on studio_hosted (leave_asked_by) where leave_asked_by is not null;
create index studio_hosted_ended_by on studio_hosted (ended_by) where ended_by is not null;
alter table studio_hosted enable row level security;
alter table studio_hosted force row level security;
create policy org_isolation on studio_hosted
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_addresses (
  org_id uuid not null,
  hosted_id uuid not null,
  address text not null check (length(address) between 1 and 260),
  note text not null default '' check (length(note) <= 200),
  added_by uuid references users(id) on delete set null,
  added_at timestamptz not null,
  primary key (org_id, hosted_id, address),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade
);
create index studio_hosted_addresses_added_by on studio_hosted_addresses (added_by) where added_by is not null;
alter table studio_hosted_addresses enable row level security;
alter table studio_hosted_addresses force row level security;
create policy org_isolation on studio_hosted_addresses
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_addresses as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_addresses as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_addresses as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_domains (
  org_id uuid not null,
  hosted_id uuid not null,
  name text not null check (name ~ '^[a-z0-9.-]{3,253}$'),
  state text not null default 'waiting' check (state in ('waiting', 'certificate', 'ready', 'used')),
  created_at timestamptz not null,
  -- Since when the name leads to us. Without it, others may ask for the same name.
  proven_at timestamptz,
  looked_at timestamptz,
  next_at timestamptz not null,
  tries integer not null default 0 check (tries >= 0),
  problem text check (problem ~ '^[a-z][a-z_]{0,59}$'),
  certificate text check (octet_length(certificate) <= 65536),
  key_encrypted bytea check (octet_length(key_encrypted) <= 16384),
  account_encrypted bytea check (octet_length(account_encrypted) <= 16384),
  valid_from timestamptz,
  valid_until timestamptz,
  told_at timestamptz,
  primary key (org_id, hosted_id),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade,
  check ((certificate is null) = (key_encrypted is null)),
  check (state not in ('ready', 'used') or certificate is not null)
);
create unique index studio_hosted_domains_name on studio_hosted_domains (name) where proven_at is not null;
create index studio_hosted_domains_next on studio_hosted_domains (next_at);
alter table studio_hosted_domains enable row level security;
alter table studio_hosted_domains force row level security;
create policy org_isolation on studio_hosted_domains
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_domains as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_domains as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_domains as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_hosted_challenges (
  org_id uuid not null,
  hosted_id uuid not null,
  name text not null check (name ~ '^[a-z0-9.-]{3,253}$'),
  token text not null check (token ~ '^[A-Za-z0-9_-]{10,200}$'),
  answer text not null check (length(answer) between 10 and 500),
  expires_at timestamptz not null,
  primary key (org_id, hosted_id, token),
  foreign key (org_id, hosted_id) references studio_hosted (org_id, id) on delete cascade
);
create index studio_hosted_challenges_token on studio_hosted_challenges (name, token);
create index studio_hosted_challenges_expires on studio_hosted_challenges (expires_at);
alter table studio_hosted_challenges enable row level security;
alter table studio_hosted_challenges force row level security;
create policy org_isolation on studio_hosted_challenges
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_hosted_challenges as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_hosted_challenges as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_hosted_challenges as restrictive for select to nexgile_app using ((select public.guest_open()));

create function studio_hosted_open(wanted text) returns integer
language sql stable security definer set search_path = pg_catalog, public as $$
  select count(*)::int from public.studio_hosted where state <> 'ended' and region = wanted
$$;
revoke all on function studio_hosted_open(text) from public;
grant execute on function studio_hosted_open(text) to nexgile_app;
