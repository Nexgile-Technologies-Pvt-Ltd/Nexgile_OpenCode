-- KNW-4 (#1943): what a meeting decided, and where in the project it belongs
-- (apps/platform-api/src/specs/meetings, docs/specs/knowledge.md#what-a-meeting-decided).
--
-- spec_meeting_readings: an agent read a file of Knowledge (a recording that was written down, a transcript, typed notes) for a project.
-- One for each file and project. parts, parts_read: a long meeting is read in parts, one agent job after the other; what was found in
-- the parts that were read stays when the reading stops. words_hash: of what was said, without the names, which people correct later.
-- until_second, of_second: how far that is, where the text has times. is_cut: the meeting is longer than what is read. left_out: points that rested on words that nobody said. job_id: the agent job at work or the
-- last one, without a foreign key: jobs are deleted after 90 days. refusal: why no job could start (`{code, reason}`).
-- spec_meeting_points: one decision, one thing to do, or something that was only talked about, with the words of the meeting it rests on.
-- document_id and at: the page it belongs to and its statement there; title and folder: a new page. found: the place that the agent
-- named, once a person chose another. was: the statement as it stood when the
-- agent read it: a change goes in only where it still stands. result_type, result_id: what a press made of it. Until then it changes nothing.
-- problem: why the last press could not write it.
-- spec_project_phases.note: what a meeting said about the time ("Invoice payment: not before February").
-- spec_projects.speaker_names: whether a card and a source name who said it; false: "a participant".
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies. Whoever
-- may not open the file reads neither (the policies of knowledge_chapters), and a point about a page is for who may open the page.
-- Expand only: new tables, two new columns.
create table spec_meeting_readings (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  file_id uuid not null,
  file_version integer not null,
  words_hash text not null check (length(words_hash) = 64),
  parts smallint not null check (parts between 1 and 16),
  parts_read smallint not null default 0 check (parts_read between 0 and parts),
  until_second integer check (until_second >= 0),
  of_second integer check (of_second >= 0),
  is_cut boolean not null default false,
  left_out integer not null default 0,
  job_id uuid,
  refusal jsonb,
  started_by uuid references users (id) on delete set null,
  started_at timestamptz not null,
  updated_at timestamptz not null,
  unique (org_id, id),
  unique (org_id, project_id, file_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade
);
create index spec_meeting_readings_file_idx on spec_meeting_readings (org_id, file_id);
create index spec_meeting_readings_job_idx on spec_meeting_readings (job_id) where job_id is not null;
create index spec_meeting_readings_started_by_idx on spec_meeting_readings (started_by) where started_by is not null;

create table spec_meeting_points (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  reading_id uuid not null,
  file_id uuid not null,
  part smallint not null,
  position integer not null,
  kind text not null check (kind in ('change', 'add', 'remove', 'page', 'against', 'todo', 'discussed')),
  document_id uuid,
  at text check (char_length(at) <= 200),
  title text check (char_length(title) between 1 and 200),
  folder text[] not null default '{}',
  found jsonb,
  was text,
  text text not null check (char_length(text) <= 2000),
  short text not null check (char_length(short) between 1 and 200),
  not_before text check (char_length(not_before) <= 200),
  phase_id uuid,
  who text check (char_length(who) <= 200),
  quote text not null check (char_length(quote) between 1 and 1000),
  heading text,
  second integer check (second >= 0),
  speaker text check (char_length(speaker) <= 200),
  ticked boolean not null default true,
  state text not null default 'open' check (state in ('open', 'asked', 'done', 'dropped')),
  dropped_second integer check (dropped_second >= 0),
  result_type text check (result_type in ('suggestion', 'comment', 'page', 'work_item', 'phase')),
  result_id uuid,
  problem text check (char_length(problem) <= 60),
  done_by uuid references users (id) on delete set null,
  done_at timestamptz,
  asked_user_id uuid references users (id) on delete set null,
  asked_by uuid references users (id) on delete set null,
  asked_at timestamptz,
  unique (org_id, id),
  check ((result_type is null) = (result_id is null)),
  foreign key (org_id, reading_id) references spec_meeting_readings (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id),
  foreign key (org_id, phase_id) references spec_project_phases (org_id, id) on delete set null (phase_id)
);
create index spec_meeting_points_reading_idx on spec_meeting_points (org_id, reading_id, position);
create index spec_meeting_points_project_idx on spec_meeting_points (org_id, project_id);
create index spec_meeting_points_file_idx on spec_meeting_points (org_id, file_id);
create index spec_meeting_points_document_idx on spec_meeting_points (org_id, document_id) where document_id is not null;
create index spec_meeting_points_phase_idx on spec_meeting_points (org_id, phase_id) where phase_id is not null;
create index spec_meeting_points_done_by_idx on spec_meeting_points (done_by) where done_by is not null;
create index spec_meeting_points_asked_idx on spec_meeting_points (asked_user_id) where asked_user_id is not null;
create index spec_meeting_points_asked_by_idx on spec_meeting_points (asked_by) where asked_by is not null;

do $$
declare t text;
begin
  foreach t in array array['spec_meeting_readings', 'spec_meeting_points'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
    execute format('create policy private_area on %I as restrictive for select to nexgile_app using ((select public.private_areas_open()) or project_id not in (select public.private_areas_shut()))', t);
    execute format($p$create policy kept_from_model on %1$I as restrictive for select to nexgile_app using ((select coalesce(current_setting('app.model', true), '')) = '' or exists (select 1 from public.knowledge_files f where f.org_id = %1$I.org_id and f.id = %1$I.file_id))$p$, t);
    execute format($p$create policy source_readers on %1$I as restrictive for select to nexgile_app using ((select current_setting('app.file_reader', true)) = 'platform' or exists (select 1 from public.knowledge_files f where f.org_id = %1$I.org_id and f.id = %1$I.file_id))$p$, t);
  end loop;
end $$;

create policy area_limit on spec_meeting_readings as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or file_id in (select public.area_files()));
create policy area_limit on spec_meeting_points as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]) or (file_id in (select public.area_files()) and (document_id is null or document_id in (select public.area_documents()))));

alter table spec_project_phases add column note text check (char_length(note) <= 2000);
alter table spec_projects add column speaker_names boolean not null default true;
