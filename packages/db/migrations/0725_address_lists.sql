-- CTL-4 (#2384): an organisation that is reached only from its own addresses (docs/cloud/allowed-addresses.md).
--
-- org_address_lists: what the organisation set. mode: `watch` refuses nobody and writes down who would have been refused. anywhere: the
--   groups that no range holds. ask: whom somebody asks who is refused, in the words of the organisation. version: goes up with each
--   change, and tells each copy of the platform that its own copy of the list is an old one. No row: there is no list.
--
-- org_address_ranges: the addresses, each with a name and with the groups that it is for: `people` in a browser, `tokens` of a person or an app
--   that they connected, `service_tokens` of the organisation.
--
-- org_address_refusals: who was refused, or would have been (`refused` false), counted: one row for each caller, address and program, until
--   the daily `address_lists.sweep` deletes it 30 days after its last time. who: the person, the token, or the grant of the app, whichever
--   it was. app: the name of that app. address: null when no proxy in front said it.
--
-- org_address_ways_back: the one way in for an Owner who is refused: a link by email, good once and for 15 minutes. Only the SHA-256 of its
--   token is kept. After it was used, let_in_until says how long the session that used it is let in from anywhere.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys starting with org_id. The list and its ranges have no guest_limit: each request of a guest is decided with them. All of it goes with the organisation; the rows of a person go with the person.
-- Expand only: four new tables that the release before this one does not know.
create table org_address_lists (
  org_id uuid primary key references organizations (id) on delete cascade,
  mode text not null check (mode in ('off', 'watch', 'on')),
  anywhere text[] not null check (anywhere <@ array['people', 'tokens', 'service_tokens']),
  ask text not null check (char_length(ask) <= 300),
  version integer not null check (version > 0),
  since timestamptz,
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null,
  check ((mode = 'off') = (since is null))
);
create index org_address_lists_changed_by_idx on org_address_lists (changed_by) where changed_by is not null;

create table org_address_ranges (
  org_id uuid not null references org_address_lists (org_id) on delete cascade,
  range cidr not null,
  name text not null check (char_length(name) between 1 and 200),
  groups text[] not null check (groups <@ array['people', 'tokens', 'service_tokens'] and cardinality(groups) between 1 and 3),
  primary key (org_id, range)
);

create table org_address_refusals (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  refused boolean not null,
  caller text not null check (caller in ('people', 'tokens', 'service_tokens')),
  who uuid not null,
  user_id uuid references users (id) on delete cascade,
  app text check (char_length(app) <= 200),
  address inet,
  user_agent text check (char_length(user_agent) <= 512),
  times integer not null check (times > 0),
  first_at timestamptz not null,
  last_at timestamptz not null,
  primary key (org_id, id),
  unique nulls not distinct (org_id, refused, who, address, user_agent)
);
create index org_address_refusals_last_idx on org_address_refusals (org_id, last_at desc, id desc);
create index org_address_refusals_user_idx on org_address_refusals (user_id) where user_id is not null;

create table org_address_ways_back (
  org_id uuid not null references organizations (id) on delete cascade,
  id uuid not null,
  user_id uuid not null references users (id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  sent_at timestamptz not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  session_id uuid,
  let_in_until timestamptz,
  primary key (org_id, id),
  check ((used_at is null) = (session_id is null) and (used_at is null) = (let_in_until is null))
);
create index org_address_ways_back_user_idx on org_address_ways_back (user_id);
create index org_address_ways_back_session_idx on org_address_ways_back (org_id, session_id) where session_id is not null;
create index org_address_ways_back_let_in_idx on org_address_ways_back (let_in_until) where let_in_until is not null;

do $$
declare
  t text;
begin
  foreach t in array array['org_address_lists', 'org_address_ranges', 'org_address_refusals', 'org_address_ways_back'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    if t in ('org_address_refusals', 'org_address_ways_back') then
      execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
    end if;
  end loop;
end $$;
