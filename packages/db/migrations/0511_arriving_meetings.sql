-- KNW-6 (#1945): meetings that arrive by themselves (apps/platform-api/src/knowledge/meetings, docs/specs/meetings-arrive.md).
--
-- connected_system_people (0402): somebody who signed in where their meetings are. looked_to: until when their meetings were looked for;
--   null: never, or not since they signed in there anew. next_look_at: when the job looks again; null: they chose none. looked_at,
--   look_problem: how the last look went (a code). told_at: when they were told that their sign-in ended, once each time.
--
-- meeting_choices: which meetings of a person come to a project: a series (series_key names it there), those with certain words in their
--   name, or every other one after a question. name: the series' name, or the words. is_private: only that person gets them.
--   agreed_at: when they said that everybody in these meetings knows it; outside_agreed_at: the same of people from outside.
--
-- meeting_arrivals: one row for each meeting that a choice was for, its person and project. A meeting that no choice was for is in no table.
--   external_id: which meeting it is, the same for everybody who was in it. ref: what the place needs to find it. outside_count: people from
--   outside who were in it or invited, null: nobody can say. state, reason: ARRIVING_MEETING_STATES, ARRIVING_MEETING_REFUSALS. next_try_at:
--   when its transcript is asked for again. file_id: the file of one that only its person has. read_at: when an agent was asked what it
--   decided (KNW-4), or it was settled that none is.
--
-- knowledge_meetings: one row for each meeting of a source, as knowledge_threads (0341) has the threads. via_user: with whose account it is read.
--   series: the folder it is in, which keeps the name that the series had with its first meeting. due, looked_in: as there. follow_until: so long the file
--   is as the transcript is there. agreed_by, agreed_at, outside_knew: whose word it was that everybody knows, which stands at the file. The row goes with
--   the file, and stays when the source lost its connection.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, keys
-- starting with org_id. The first two tables are their person's alone (the policy own_rows): the setting that shows a private area
-- (0429) says whose they are. area_limit (SGN-7) on knowledge_meetings by the source's project. Expand only.
alter table connected_system_people add column looked_to timestamptz;
alter table connected_system_people add column next_look_at timestamptz;
alter table connected_system_people add column looked_at timestamptz;
alter table connected_system_people add column look_problem text check (char_length(look_problem) <= 60);
alter table connected_system_people add column told_at timestamptz;
-- connected_system_people_look_idx, for next_look_at: 0568 builds it, because the table is there already and people write to it meanwhile.

create table meeting_choices (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  kind text not null check (kind in ('series', 'words', 'ask')),
  series_key text check (char_length(series_key) between 1 and 600),
  name text check (char_length(name) <= 300),
  is_private boolean not null,
  agreed_at timestamptz,
  outside_agreed_at timestamptz,
  created_at timestamptz not null,
  unique (org_id, id),
  check ((kind = 'series') = (series_key is not null)),
  check ((kind = 'ask') = (name is null)),
  check ((kind = 'ask') = (agreed_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create unique index meeting_choices_once on meeting_choices (org_id, project_id, connection_id, user_id, kind, (coalesce(series_key, lower(name), '')));
create index meeting_choices_person_idx on meeting_choices (org_id, user_id, connection_id);
create index meeting_choices_connection_idx on meeting_choices (org_id, connection_id);

create table meeting_arrivals (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  connection_id uuid not null,
  user_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  ref text not null check (char_length(ref) <= 2048),
  url text check (char_length(url) between 1 and 2048),
  name text not null check (char_length(name) <= 300),
  series_key text check (char_length(series_key) between 1 and 600),
  series text check (char_length(series) <= 300),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  outside_count integer check (outside_count >= 0),
  outside_names text[] not null default '{}',
  state text not null check (state in ('asked', 'outside', 'waiting', 'none', 'taken', 'left', 'refused')),
  reason text check (char_length(reason) <= 60),
  is_private boolean not null,
  agreed_at timestamptz,
  outside_agreed_at timestamptz,
  file_id uuid,
  next_try_at timestamptz,
  read_at timestamptz,
  found_at timestamptz not null,
  changed_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, user_id, connection_id, project_id, external_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete set null (file_id)
);
create index meeting_arrivals_project_idx on meeting_arrivals (org_id, project_id, external_id);
create index meeting_arrivals_connection_idx on meeting_arrivals (org_id, connection_id);
create index meeting_arrivals_file_idx on meeting_arrivals (org_id, file_id) where file_id is not null;

create table knowledge_meetings (
  id uuid primary key,
  org_id uuid not null references organizations (id) on delete cascade,
  source_id uuid not null,
  external_id text not null check (char_length(external_id) between 1 and 500),
  ref text not null check (char_length(ref) <= 2048),
  url text check (char_length(url) between 1 and 2048),
  via_user uuid references users (id) on delete set null,
  name text not null check (char_length(name) <= 300),
  series_key text check (char_length(series_key) between 1 and 600),
  series text check (char_length(series) <= 300),
  started_at timestamptz not null,
  ended_at timestamptz not null,
  due boolean not null default true,
  looked_in uuid,
  follow_until timestamptz,
  agreed_by uuid references users (id) on delete set null,
  agreed_at timestamptz not null,
  outside_knew boolean not null,
  brought_at timestamptz not null,
  unique (org_id, source_id, external_id),
  foreign key (org_id, source_id) references knowledge_sources (org_id, id) on delete cascade
);
create index knowledge_meetings_source_idx on knowledge_meetings (org_id, source_id, id);
create index knowledge_meetings_due_idx on knowledge_meetings (org_id, source_id) where due;
create index knowledge_meetings_via_idx on knowledge_meetings (via_user) where via_user is not null;
create index knowledge_meetings_agreed_by_idx on knowledge_meetings (agreed_by) where agreed_by is not null;

do $$
declare t text;
begin
  foreach t in array array['meeting_choices', 'meeting_arrivals', 'knowledge_meetings'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
  foreach t in array array['meeting_choices', 'meeting_arrivals'] loop
    execute format($p$create policy own_rows on %I as restrictive for select to nexgile_app using ((select current_setting('app.private_reader', true)) = 'platform' or user_id::text = (select current_setting('app.private_reader', true)))$p$, t);
  end loop;
end $$;
create policy area_limit on knowledge_meetings as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.knowledge_sources parent where parent.org_id = knowledge_meetings.org_id and parent.id = knowledge_meetings.source_id));
