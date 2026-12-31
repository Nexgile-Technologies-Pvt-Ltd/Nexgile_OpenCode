-- MCH-9 (#2334): machines that an organisation connects itself, on which its workspaces can run (docs/cloud/own-machines.md,
-- docs/adr/0045-workspaces-on-a-customers-machine.md, apps/own-machine, apps/platform-api/src/modules/own-machines).
--
-- own_machines: one for each machine that was paired. facts, labels, isolation, image, version, protocol, load, update_state: what its program said
-- last of the machine and of itself; facts are its processors, memory, disk and graphics cards, and never an address. image: the image that the
-- program has ready, which new runners there start from. trusted_only: only owners, admins and the people of own_machine_people may have workspaces on it.
-- paused_at: it gets nothing new. removed_at: its program is refused from then on; the row stays, because workspaces say on which machine they were.
-- line_*: the one connection that the program holds open, and the copy of platform-api that has it: its address inside the platform, the start of
-- the program (line_run) and when it answered last. Null: it is away. notice: what an administrator should look at: a second copy of the program, or
-- a clock that is wrong. clock_ms: how far its clock was from ours.
--
-- own_machine_keys: the keys that pair a machine, each as its SHA-256. A key works once, until expires_at. machine_id: the machine that it
-- pairs again; null: a new one. used_by: the machine that used it.
--
-- own_machine_certificates: what a machine signs its connection with. The private key never leaves the machine. A certificate is renewed over
-- the connection; the one before it ends as soon as the new one was used (first_used_at), and all of them when the machine is removed.
--
-- own_machine_people: who may have workspaces on a machine for trusted people.
--
-- own_machine_leftovers: what was to be deleted on a machine that was away: it does so when it is back. ref names a container or a disk by the ids of ours.
--
-- workspaces.own_machine_id: the machine that the workspace runs on; null: in our cloud. Its disk is there, so it never changes.
--
-- runner_capacity_count() (0022, 0577) counts the runners of our cloud: a workspace on a machine of its organisation takes no room there. The code of
-- the release before counts them once a minute (its recount) and is right again with the next change; the limits of a plan hold for both.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, keys and
-- indexes starting with org_id. A connection names its certificate, and a program its key, before the organisation is known: those two have an
-- index of their own. Expand only: new tables, and one column without a default.
create table own_machines (
  id uuid not null,
  org_id uuid not null,
  name text not null check (char_length(name) between 1 and 100),
  system text not null check (system in ('linux', 'windows', 'macos')),
  system_version text not null default '' check (char_length(system_version) <= 100),
  facts jsonb not null default '{}' check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 16384),
  labels text[] not null default '{}' check (cardinality(labels) <= 50),
  isolation text not null default 'container' check (isolation in ('container', 'microvm', 'none')),
  image text check (char_length(image) between 1 and 512),
  version text not null check (version ~ '^[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}$'),
  protocol smallint not null default 1 check (protocol between 1 and 1000),
  load jsonb check (jsonb_typeof(load) = 'object' and octet_length(load::text) <= 4096),
  update_state jsonb check (jsonb_typeof(update_state) = 'object' and octet_length(update_state::text) <= 4096),
  notice jsonb check (jsonb_typeof(notice) = 'object' and octet_length(notice::text) <= 1024),
  clock_ms bigint,
  trusted_only boolean not null default false,
  paired_by uuid references users (id) on delete set null,
  paired_at timestamptz not null,
  paused_at timestamptz,
  paused_by uuid references users (id) on delete set null,
  removed_at timestamptz,
  removed_by uuid references users (id) on delete set null,
  line_id uuid,
  line_run uuid,
  line_address text check (char_length(line_address) between 1 and 300),
  line_since timestamptz,
  line_seen_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id),
  foreign key (org_id) references organizations (id) on delete cascade,
  check ((line_id is null) = (line_run is null) and (line_id is null) = (line_address is null) and (line_id is null) = (line_since is null) and (line_id is null) = (line_seen_at is null)),
  check (removed_at is null or line_id is null)
);
create unique index own_machines_id on own_machines (id);
create unique index own_machines_name on own_machines (org_id, lower(name)) where removed_at is null;
create index own_machines_paired_by on own_machines (paired_by) where paired_by is not null;
create index own_machines_paused_by on own_machines (paused_by) where paused_by is not null;
create index own_machines_removed_by on own_machines (removed_by) where removed_by is not null;
create index own_machines_line on own_machines (line_seen_at) where line_id is not null;

create table own_machine_keys (
  id uuid not null,
  org_id uuid not null,
  machine_id uuid,
  key_hash bytea not null check (octet_length(key_hash) = 32),
  made_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid,
  ended_at timestamptz,
  primary key (org_id, id),
  foreign key (org_id) references organizations (id) on delete cascade,
  foreign key (org_id, machine_id) references own_machines (org_id, id) on delete cascade,
  foreign key (org_id, used_by) references own_machines (org_id, id) on delete cascade,
  check ((used_at is null) = (used_by is null))
);
create unique index own_machine_keys_hash on own_machine_keys (key_hash);
create index own_machine_keys_open on own_machine_keys (org_id, expires_at) where used_at is null and ended_at is null;
create index own_machine_keys_machine on own_machine_keys (org_id, machine_id) where machine_id is not null;
create index own_machine_keys_used_by on own_machine_keys (org_id, used_by) where used_by is not null;
create index own_machine_keys_made_by on own_machine_keys (made_by) where made_by is not null;

create table own_machine_certificates (
  id uuid not null,
  org_id uuid not null,
  machine_id uuid not null,
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  first_used_at timestamptz,
  ended_at timestamptz,
  ended_reason text check (ended_reason in ('renewed', 'paired_again', 'removed', 'expired')),
  primary key (org_id, id),
  foreign key (org_id, machine_id) references own_machines (org_id, id) on delete cascade,
  check ((ended_at is null) = (ended_reason is null))
);
create unique index own_machine_certificates_id on own_machine_certificates (id);
create index own_machine_certificates_machine on own_machine_certificates (org_id, machine_id, issued_at);

create table own_machine_people (
  org_id uuid not null,
  machine_id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  added_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, machine_id, user_id),
  foreign key (org_id, machine_id) references own_machines (org_id, id) on delete cascade
);
create index own_machine_people_user on own_machine_people (user_id);
create index own_machine_people_added_by on own_machine_people (added_by) where added_by is not null;

create table own_machine_leftovers (
  id uuid not null,
  org_id uuid not null,
  machine_id uuid not null,
  kind text not null check (kind in ('runner', 'volume', 'snapshot', 'resources')),
  ref text not null check (char_length(ref) between 1 and 300),
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, machine_id, kind, ref),
  foreign key (org_id, machine_id) references own_machines (org_id, id) on delete cascade
);

alter table own_machines enable row level security;
alter table own_machines force row level security;
create policy org_isolation on own_machines
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machines as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machines as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machines as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_keys enable row level security;
alter table own_machine_keys force row level security;
create policy org_isolation on own_machine_keys
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_keys as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_keys as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_keys as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_certificates enable row level security;
alter table own_machine_certificates force row level security;
create policy org_isolation on own_machine_certificates
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_certificates as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_certificates as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_certificates as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_people enable row level security;
alter table own_machine_people force row level security;
create policy org_isolation on own_machine_people
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_people as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_people as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_people as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table own_machine_leftovers enable row level security;
alter table own_machine_leftovers force row level security;
create policy org_isolation on own_machine_leftovers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on own_machine_leftovers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on own_machine_leftovers as permissive for select to nexgile_backup using (true);
create policy guest_limit on own_machine_leftovers as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table workspaces add column own_machine_id uuid;
alter table workspaces add constraint workspaces_own_machine_fkey foreign key (org_id, own_machine_id) references own_machines (org_id, id) not valid;

create or replace function runner_capacity_count() returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  delta integer := 0;
  drains integer := 0;
begin
  if tg_op in ('UPDATE', 'DELETE') and old.own_machine_id is null then
    delta := delta - runner_capacity_holds(old.desired_state, old.state);
    drains := drains - runner_capacity_draining(old.desired_state, old.state);
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.own_machine_id is null then
    delta := delta + runner_capacity_holds(new.desired_state, new.state);
    drains := drains + runner_capacity_draining(new.desired_state, new.state);
  end if;
  if delta <> 0 or drains <> 0 then
    update runner_capacity set running = greatest(running + delta, 0), draining = greatest(draining + drains, 0) where id = 1;
  end if;
  return null;
end
$$;
