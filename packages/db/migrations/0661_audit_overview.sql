-- SEE-6 (#2199): the audit log begins with an overview (docs/agents/audit-overview.md, docs/cloud/audit-log.md, "The overview").
--
-- Counts of days that are over, so that a year of five million events is added up in well under two seconds. They hold nothing that the log
-- does not hold, and the log stays what counts: what is not in the counts yet is read from the log itself, in the same statement.
--
-- audit_counted: how far the counts of an organisation reach. `seq`: every sealed row up to it is counted. `kept_from`: the first day whose
-- counts are whole. Before it the retention took rows away, and what is left of them is read from the log.
-- audit_day_counts: events of a day of UTC, one row or more for the same thing: whoever reads adds them up. '' stands for nothing.
-- audit_day_actors: the same with who did it, for a filter by one person or program. Fifty times as many rows, so the numbers of all come from the first.
-- audit_month_actors: who did what in a month of UTC, once each: how many people there were in a year.
-- audit_person_quarters: when a person changed something, or was refused, by the quarter of an hour. For "Worth a look": many refusals,
-- changes in the night. Every time zone of today is a multiple of a quarter of an hour away from UTC.
-- audit_person_countries: from which countries a person was at work here, and since when. The country is looked up in the product.
-- audit_looks_seen: what somebody said they have seen under "Worth a look", with their note.
-- audit_readers: the programs that follow the log (audit.follow), and how often each one usually asks: one that has stopped shows.
-- audit_proofs: the checks of the hash chain of an organisation: the weekly one, and those that somebody asked for.
-- api_tokens and ended_api_tokens, rested_from and rested_until: the last time that a token was used after a rest of months, and the use before that.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies, an
-- index that starts with org_id. Expand only.
create table audit_counted (
  org_id uuid primary key references organizations(id) on delete cascade,
  seq bigint not null default 0 check (seq >= 0),
  kept_from date not null default '-infinity',
  -- When everything before that day was counted.
  counted_at timestamptz not null default '-infinity'
);

create table audit_day_counts (
  org_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  actor_type text not null,
  action text not null,
  target_type text not null,
  outcome text not null,
  events integer not null check (events > 0)
);
create index audit_day_counts_day_idx on audit_day_counts (org_id, day);

create table audit_day_actors (
  org_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  actor_type text not null,
  actor_id text not null,
  action text not null,
  target_type text not null,
  outcome text not null,
  events integer not null check (events > 0)
);
create index audit_day_actors_day_idx on audit_day_actors (org_id, day);
create index audit_day_actors_actor_idx on audit_day_actors (org_id, actor_id, day);

create table audit_month_actors (
  org_id uuid not null references organizations(id) on delete cascade,
  -- Its first day.
  month date not null,
  actor_type text not null,
  actor_id text not null,
  action text not null,
  target_type text not null,
  outcome text not null,
  primary key (org_id, month, actor_type, actor_id, action, target_type, outcome)
);

create table audit_person_quarters (
  org_id uuid not null references organizations(id) on delete cascade,
  at timestamptz not null,
  person_id text not null,
  changes integer not null check (changes >= 0),
  refusals integer not null check (refusals >= 0),
  check (changes + refusals > 0)
);
create index audit_person_quarters_at_idx on audit_person_quarters (org_id, at);

create table audit_person_countries (
  org_id uuid not null references organizations(id) on delete cascade,
  person_id text not null,
  country text not null check (country ~ '^[A-Z]{2}$'),
  first_at timestamptz not null,
  last_at timestamptz not null check (last_at >= first_at),
  primary key (org_id, person_id, country)
);

create table audit_looks_seen (
  org_id uuid not null references organizations(id) on delete cascade,
  look text not null check (char_length(look) between 3 and 400),
  note text not null check (char_length(note) between 1 and 500),
  seen_by uuid references users(id) on delete set null,
  seen_at timestamptz not null,
  -- When it was, so that the retention can take the row with the events.
  at timestamptz not null,
  -- How much there was of it when they saw it: far more of it shows again.
  count integer not null check (count > 0),
  primary key (org_id, look)
);
create index audit_looks_seen_by_idx on audit_looks_seen (seen_by) where seen_by is not null;

create table audit_readers (
  org_id uuid not null references organizations(id) on delete cascade,
  token_id uuid not null,
  first_at timestamptz not null,
  last_at timestamptz not null,
  calls bigint not null default 1 check (calls > 0),
  -- The usual time between two of its calls, in seconds. Null: it asked once.
  usual_seconds double precision check (usual_seconds >= 0),
  -- The last time that it was away for longer than usual, and is back since.
  away_from timestamptz,
  away_until timestamptz,
  primary key (org_id, token_id),
  check ((away_from is null) = (away_until is null))
);

create table audit_proofs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  -- Null: the weekly check.
  asked_by uuid references users(id) on delete set null,
  asked_at timestamptz not null,
  ended_at timestamptz,
  -- waits: it is asked for, or at work. stopped: it could not be done, and says nothing about the log.
  state text not null check (state in ('waits', 'whole', 'broken', 'stopped')),
  rows_checked bigint check (rows_checked >= 0),
  last_seq bigint,
  -- When the last event happened that it checked.
  until_at timestamptz,
  broken_seq bigint,
  broken_at timestamptz,
  why text check (char_length(why) between 1 and 40),
  check ((state = 'waits') = (ended_at is null)),
  check ((state = 'broken') = (broken_seq is not null))
);
create index audit_proofs_org_idx on audit_proofs (org_id, asked_at desc);
create unique index audit_proofs_waits_idx on audit_proofs (org_id) where state = 'waits';
create index audit_proofs_asked_by_idx on audit_proofs (asked_by) where asked_by is not null;

alter table api_tokens add column rested_from timestamptz, add column rested_until timestamptz;
alter table ended_api_tokens add column rested_from timestamptz, add column rested_until timestamptz;

do $$
declare t text;
begin
  foreach t in array array['audit_counted', 'audit_day_counts', 'audit_day_actors', 'audit_month_actors', 'audit_person_quarters', 'audit_person_countries', 'audit_looks_seen', 'audit_readers', 'audit_proofs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open()))', t);
  end loop;
end
$$;

-- What is counted and proven, the request role reads and never writes: it could say that a broken log is whole.
revoke insert, update, delete on audit_counted, audit_day_counts, audit_day_actors, audit_month_actors, audit_person_quarters, audit_person_countries from nexgile_app;
-- Somebody asks for a check, and only the check says how it ended.
revoke insert, update, delete on audit_proofs from nexgile_app;
grant insert (id, org_id, asked_by, asked_at, state) on audit_proofs to nexgile_app;
