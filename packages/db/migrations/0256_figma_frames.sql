-- DSI-5 (#1099): frames in Figma as sources of requirements (apps/platform-api/src/specs/frames, docs/specs/figma-frames.md).
--
-- spec_projects.figma_ready_only: only a frame that is marked ready for development in Figma can become a source.
--
-- figma_files: the files in Figma that a project reads frames of, chosen by an Owner or Admin of the organisation.
--   connection_id: null once the connection was taken away: nothing is asked any more, and what was read stays.
--   file_version: Figma's version of the file whose frames were read last; the same one again: nothing to read.
--   due_at: when Figma is asked next; null while no source names a frame of the file. wait_until: Figma asked us to wait
--     until then. problem: why the last question failed, a word. lease_until: a run is at it.
--   hook_*: the webhook that Nexgile made for the file, where the token may: its id in our address, its id in Figma, and
--     the passcode that Figma sends with each message, encrypted with the organisation's key. hook_tried_at: when we last
--     tried to make one.
--   removed_at: somebody took the file off the project; its frames stay with the sources that name them.
--
-- figma_frames: a frame of such a file that somebody named. state: `waiting` it was not read yet; `here`; `gone` it is not
--   in the file any more. version counts what was seen of it, 0 before the first reading.
--
-- figma_frame_versions: what a frame held: its texts, parts and states (`content`, what somebody designed), and its picture
--   (`picture_id`, an object of the class `figma_picture`). picture: `waiting`, `here`, or `none` where Figma made none.
--   width, height: of the frame, in pixels. Only the newest one and those that a source rests on are kept.
--
-- requirement_source_frames: one row for each source of the kind `frame`. seen_version: the version somebody named or
--   confirmed; null before the frame was read. state: `same` the frame shows what it showed then; `changed` it does not
--   (now_version), and differences names what is different, difference_count how much; `gone`. changed_at, told_at: as in
--   requirement_source_files.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: four new tables, a column with a constant default, and one more
-- value of a check.
alter table spec_projects add column figma_ready_only boolean not null default false;

create table figma_files (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  connection_id uuid,
  file_key text not null check (file_key ~ '^[A-Za-z0-9_-]{1,128}$'),
  name text not null check (char_length(name) between 1 and 300),
  file_version text check (char_length(file_version) between 1 and 100),
  asked_at timestamptz,
  due_at timestamptz,
  wait_until timestamptz,
  lease_until timestamptz,
  failures integer not null default 0 check (failures >= 0),
  problem text check (problem ~ '^[a-z][a-z0-9_]{0,59}$'),
  hook_id uuid unique,
  hook_external_id text check (char_length(hook_external_id) between 1 and 100),
  hook_secret bytea,
  hook_heard_at timestamptz,
  hook_tried_at timestamptz,
  removed_at timestamptz,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, project_id, file_key),
  check ((hook_id is null) = (hook_secret is null) and (hook_id is null) = (hook_external_id is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, connection_id) references knowledge_connections (org_id, id) on delete set null (connection_id)
);
create index figma_files_connection_idx on figma_files (org_id, connection_id, file_key) where connection_id is not null;
create index figma_files_due_idx on figma_files (due_at) where due_at is not null and connection_id is not null;
create index figma_files_created_by_idx on figma_files (created_by) where created_by is not null;
alter table figma_files enable row level security;
alter table figma_files force row level security;
create policy org_isolation on figma_files
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on figma_files as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on figma_files as permissive for select to nexgile_backup using (true);

create table figma_frames (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  file_id uuid not null,
  node_id text not null check (char_length(node_id) between 1 and 200),
  name text not null check (char_length(name) between 1 and 300),
  state text not null default 'waiting' check (state in ('waiting', 'here', 'gone')),
  version integer not null default 0 check (version >= 0),
  ready boolean,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, file_id, node_id),
  check (state <> 'here' or version > 0),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, file_id) references figma_files (org_id, id) on delete cascade
);
create index figma_frames_project_idx on figma_frames (org_id, project_id);
alter table figma_frames enable row level security;
alter table figma_frames force row level security;
create policy org_isolation on figma_frames
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on figma_frames as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on figma_frames as permissive for select to nexgile_backup using (true);

create table figma_frame_versions (
  frame_id uuid not null,
  version integer not null check (version >= 1),
  org_id uuid not null,
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  width integer not null check (width >= 0),
  height integer not null check (height >= 0),
  picture text not null default 'waiting' check (picture in ('waiting', 'here', 'none')),
  picture_id uuid references objects (id) on delete set null,
  read_at timestamptz not null,
  primary key (frame_id, version),
  foreign key (org_id, frame_id) references figma_frames (org_id, id) on delete cascade
);
create index figma_frame_versions_frame_idx on figma_frame_versions (org_id, frame_id);
create index figma_frame_versions_picture_idx on figma_frame_versions (picture_id) where picture_id is not null;
alter table figma_frame_versions enable row level security;
alter table figma_frame_versions force row level security;
create policy org_isolation on figma_frame_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on figma_frame_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on figma_frame_versions as permissive for select to nexgile_backup using (true);

create table requirement_source_frames (
  source_id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  frame_id uuid not null,
  seen_version integer check (seen_version >= 1),
  state text not null default 'same' check (state in ('same', 'changed', 'gone')),
  now_version integer check (now_version >= 1),
  differences jsonb check (jsonb_typeof(differences) = 'array'),
  difference_count integer not null default 0 check (difference_count >= 0),
  changed_at timestamptz,
  told_at timestamptz,
  check ((state = 'same') = (changed_at is null)),
  check ((state = 'changed') = (now_version is not null) and (state = 'changed') = (differences is not null)),
  check (state <> 'changed' or seen_version is not null),
  foreign key (org_id, source_id) references requirement_sources (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, frame_id) references figma_frames (org_id, id) on delete cascade
);
create index requirement_source_frames_source_idx on requirement_source_frames (org_id, source_id);
create index requirement_source_frames_frame_idx on requirement_source_frames (org_id, frame_id);
create index requirement_source_frames_project_idx on requirement_source_frames (org_id, project_id);
create index requirement_source_frames_open_idx on requirement_source_frames (org_id, project_id, changed_at desc) where state <> 'same';
alter table requirement_source_frames enable row level security;
alter table requirement_source_frames force row level security;
create policy org_isolation on requirement_source_frames
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_source_frames as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_source_frames as permissive for select to nexgile_backup using (true);

alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;
