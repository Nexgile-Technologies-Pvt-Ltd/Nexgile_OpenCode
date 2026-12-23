-- DRD-14: recorded meetings (apps/platform-api/src/knowledge/recordings, docs/adr/0029-recorded-meetings.md). A recording is a
-- version of a knowledge file until its transcript takes its place in the same version.
--
-- knowledge_recordings: one row for each such version; it moves on to the next one when a person names the speakers. agreed_by,
-- agreed_at: who said that everyone in the recording agreed to be recorded and that it is written down. seconds: its length,
-- once somebody listened to its beginning; done_seconds: so much of it is written down. finished_at: when the transcript took
-- its place. object_id: the recording after that, where the organisation keeps recordings; before that it is the version's
-- own object. deleted_at: when the recording was deleted.
create table knowledge_recordings (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  content_type text not null check (length(content_type) <= 255),
  size_bytes bigint not null check (size_bytes >= 0),
  agreed_by uuid references users (id) on delete set null,
  agreed_at timestamptz not null default now(),
  seconds double precision check (seconds >= 0),
  done_seconds double precision not null default 0 check (done_seconds >= 0),
  finished_at timestamptz,
  object_id uuid unique references objects (id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (file_id, version),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (file_id, version) references knowledge_versions (file_id, version) on delete cascade
);
create index knowledge_recordings_org_id_file_idx on knowledge_recordings (org_id, file_id, version);
-- What waits: the job that starts the due ones and deletes the old ones asks across organisations.
create index knowledge_recordings_waiting_idx on knowledge_recordings (created_at) where finished_at is null and deleted_at is null;
alter table knowledge_recordings enable row level security;
alter table knowledge_recordings force row level security;
create policy org_isolation on knowledge_recordings
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_recordings as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_recordings as permissive for select to nexgile_backup using (true);
-- With the file, or not at all, as its versions (0269).
create policy source_readers on knowledge_recordings as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_recordings.org_id and f.id = knowledge_recordings.file_id));

-- knowledge_recording_parts: what is written down of a recording that is not finished, five minutes a row, so that a run that
-- stops loses one of them at most. lines: `[{ start, end, voice, text }]`; `voice` is a number that says who speaks only
-- within the part. The rows go when the transcript is stored, when the recording fails, and with their file. Nobody reads the
-- text here: it was not looked at for secrets or personal data yet.
create table knowledge_recording_parts (
  org_id uuid not null references organizations (id) on delete cascade,
  file_id uuid not null,
  version integer not null check (version >= 1),
  part integer not null check (part >= 1),
  from_seconds double precision not null check (from_seconds >= 0),
  to_seconds double precision not null check (to_seconds > from_seconds),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  created_at timestamptz not null default now(),
  primary key (file_id, version, part),
  foreign key (org_id, file_id) references knowledge_files (org_id, id) on delete cascade,
  foreign key (file_id, version) references knowledge_recordings (file_id, version) on delete cascade
);
create index knowledge_recording_parts_org_id_file_idx on knowledge_recording_parts (org_id, file_id, version, part);
alter table knowledge_recording_parts enable row level security;
alter table knowledge_recording_parts force row level security;
create policy org_isolation on knowledge_recording_parts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on knowledge_recording_parts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on knowledge_recording_parts as permissive for select to nexgile_backup using (true);
create policy source_readers on knowledge_recording_parts as restrictive for select to nexgile_app
  using ((select current_setting('app.file_reader', true)) = 'platform'
    or exists (select 1 from knowledge_files f where f.org_id = knowledge_recording_parts.org_id and f.id = knowledge_recording_parts.file_id));

-- Why a recording has no transcript: nobody speaks in it (or a video has no sound), it is too long, or it was deleted before.
alter table knowledge_files drop constraint knowledge_files_failed_reason_check;
alter table knowledge_files add constraint knowledge_files_failed_reason_check
  check (failed_reason in ('timeout', 'too_large', 'convert_error', 'upload_rejected', 'needs_password', 'wrong_password', 'rights_protected', 'source_unavailable',
    'no_speech', 'too_long', 'recording_deleted')) not valid;
alter table knowledge_files validate constraint knowledge_files_failed_reason_check;
