-- DBR-10 (#1021): programs whose source is lost, recovered from what can be seen of them
-- (apps/platform-api/src/specs/lost-programs, docs/specs/lost-programs.md).
--
-- lost_programs: a program that runs and whose source nobody has. kind: `web` opens at test_address; `pictures` is any other
--   one, known from the pictures and recordings that people make. test_by, test_at: who said that it is a test system, and
--   when; null: nobody did, and no value may be tried on it. production: addresses of the real system, which no session may
--   open. document_id: the feature document made of it. note_number: the last number given to a screen.
--
-- lost_program_screens: a screen of it. entry: its fields, buttons and messages (`@nexgile/spec-model/program-screens`).
--   accepted: the entry as a person accepted it last, null until then: rules come from it only. waits: the entry has more than
--   that. missing: what the agent named and no page that it opened says; unchecked: what the session that runs named, until
--   it is compared with the pages. turned_down: what was seen of the rules that a person rejected as suggestions, which are
--   not suggested again. picture_name: the picture that the session took of it, until it is stored.
--
-- lost_program_tries: a value that was put into a field, and what the program did. answer: the program's words. accepted:
--   false of one that the agent made until a person accepts its screen. missing: the agent named an answer that no page says;
--   unchecked: it is not compared with the pages yet. attachment_id: the picture of the answer, an attachment of the screen.
--
-- lost_program_notes: `wish` something to look at that nobody saw yet, `question` something that the screens do not answer,
--   `aside` an entry of the list of what to look at (item_key) that a person set aside, and why.
--
-- lost_program_sessions: a turn of the test agent that goes through a program in its browser. One at a time in a project.
--
-- Expand only: five new tables, one more value of three checks.
create table lost_programs (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  version integer not null default 1 check (version >= 1),
  name text not null check (char_length(name) between 1 and 200),
  about text check (char_length(about) between 1 and 2000),
  kind text not null check (kind in ('web', 'pictures')),
  test_address text check (char_length(test_address) between 1 and 2048),
  test_by uuid references users (id) on delete set null,
  test_at timestamptz,
  production text[] not null default '{}' check (cardinality(production) <= 20),
  document_id uuid,
  screen_number integer not null default 0 check (screen_number >= 0),
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((kind = 'web') = (test_address is not null)),
  check (kind = 'pictures' or test_at is not null),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create unique index lost_programs_name_idx on lost_programs (org_id, project_id, lower(name));
create index lost_programs_document_idx on lost_programs (org_id, document_id) where document_id is not null;
create index lost_programs_test_by_idx on lost_programs (test_by) where test_by is not null;
create index lost_programs_created_by_idx on lost_programs (created_by) where created_by is not null;
alter table lost_programs enable row level security;
alter table lost_programs force row level security;
create policy org_isolation on lost_programs
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on lost_programs as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on lost_programs as permissive for select to nexgile_backup using (true);
create policy area_limit on lost_programs as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table lost_program_sessions (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  program_id uuid not null,
  status text not null check (status in ('queued', 'running', 'done', 'failed', 'stopped')),
  error_code text check (char_length(error_code) between 1 and 60),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  max_cost_usd numeric(12, 6) not null check (max_cost_usd > 0),
  workspace_id uuid references workspaces (id) on delete set null,
  started_by uuid references users (id) on delete set null,
  stopped_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  started_at timestamptz,
  finished_at timestamptz,
  check ((status in ('done', 'failed', 'stopped')) = (finished_at is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, program_id) references lost_programs (org_id, id) on delete cascade
);
create unique index lost_program_sessions_active_idx on lost_program_sessions (org_id, project_id) where status in ('queued', 'running');
create index lost_program_sessions_program_idx on lost_program_sessions (org_id, program_id, created_at desc);
create index lost_program_sessions_workspace_idx on lost_program_sessions (workspace_id) where workspace_id is not null;
create index lost_program_sessions_started_by_idx on lost_program_sessions (started_by) where started_by is not null;
create index lost_program_sessions_stopped_by_idx on lost_program_sessions (stopped_by) where stopped_by is not null;
alter table lost_program_sessions enable row level security;
alter table lost_program_sessions force row level security;
create policy org_isolation on lost_program_sessions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on lost_program_sessions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on lost_program_sessions as permissive for select to nexgile_backup using (true);
create policy area_limit on lost_program_sessions as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table lost_program_screens (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  program_id uuid not null,
  version integer not null default 1 check (version >= 1),
  number integer not null check (number >= 1),
  name text not null check (char_length(name) between 1 and 200),
  name_key text not null check (char_length(name_key) between 1 and 400),
  place text check (char_length(place) between 1 and 2048),
  entry jsonb not null check (jsonb_typeof(entry) = 'object'),
  accepted jsonb check (jsonb_typeof(accepted) = 'object'),
  waits boolean not null,
  missing text[] not null default '{}',
  unchecked text[] not null default '{}',
  turned_down text[] not null default '{}',
  by_agent boolean not null,
  session_id uuid,
  picture_name text check (picture_name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  created_by uuid references users (id) on delete set null,
  accepted_by uuid references users (id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  check ((accepted is null) = (accepted_at is null)),
  check (waits or accepted is not null),
  unique (org_id, id),
  unique (org_id, program_id, number),
  unique (org_id, program_id, name_key),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, program_id) references lost_programs (org_id, id) on delete cascade,
  foreign key (org_id, session_id) references lost_program_sessions (org_id, id) on delete set null (session_id)
);
create index lost_program_screens_project_idx on lost_program_screens (org_id, project_id);
create index lost_program_screens_session_idx on lost_program_screens (org_id, session_id) where session_id is not null;
create index lost_program_screens_created_by_idx on lost_program_screens (created_by) where created_by is not null;
create index lost_program_screens_accepted_by_idx on lost_program_screens (accepted_by) where accepted_by is not null;
alter table lost_program_screens enable row level security;
alter table lost_program_screens force row level security;
create policy org_isolation on lost_program_screens
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on lost_program_screens as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on lost_program_screens as permissive for select to nexgile_backup using (true);
create policy area_limit on lost_program_screens as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table lost_program_tries (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  screen_id uuid not null,
  field text not null check (char_length(field) between 1 and 200),
  value text not null check (char_length(value) <= 1000),
  taken boolean not null,
  answer text check (char_length(answer) between 1 and 500),
  accepted boolean not null,
  missing boolean not null default false,
  unchecked boolean not null default false,
  by_agent boolean not null,
  session_id uuid,
  picture_name text check (picture_name ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  attachment_id uuid,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, screen_id) references lost_program_screens (org_id, id) on delete cascade,
  foreign key (org_id, session_id) references lost_program_sessions (org_id, id) on delete set null (session_id),
  foreign key (attachment_id) references spec_attachments (id) on delete set null
);
create index lost_program_tries_screen_idx on lost_program_tries (org_id, screen_id, created_at, id);
create index lost_program_tries_project_idx on lost_program_tries (org_id, project_id);
create index lost_program_tries_session_idx on lost_program_tries (org_id, session_id) where session_id is not null;
create index lost_program_tries_attachment_idx on lost_program_tries (attachment_id) where attachment_id is not null;
create index lost_program_tries_created_by_idx on lost_program_tries (created_by) where created_by is not null;
alter table lost_program_tries enable row level security;
alter table lost_program_tries force row level security;
create policy org_isolation on lost_program_tries
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on lost_program_tries as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on lost_program_tries as permissive for select to nexgile_backup using (true);
create policy area_limit on lost_program_tries as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table lost_program_notes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  program_id uuid not null,
  kind text not null check (kind in ('wish', 'question', 'aside')),
  item_key text check (char_length(item_key) between 1 and 600),
  text text not null check (char_length(text) between 1 and 1000),
  answer text check (char_length(answer) between 1 and 2000),
  by_agent boolean not null,
  created_by uuid references users (id) on delete set null,
  created_at timestamptz not null,
  done_by uuid references users (id) on delete set null,
  done_at timestamptz,
  check ((kind = 'aside') = (item_key is not null)),
  check (answer is null or (kind = 'question' and done_at is not null)),
  unique (org_id, id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, program_id) references lost_programs (org_id, id) on delete cascade
);
create index lost_program_notes_program_idx on lost_program_notes (org_id, program_id, created_at, id);
create index lost_program_notes_project_idx on lost_program_notes (org_id, project_id);
create unique index lost_program_notes_aside_idx on lost_program_notes (org_id, program_id, item_key) where kind = 'aside';
create index lost_program_notes_created_by_idx on lost_program_notes (created_by) where created_by is not null;
create index lost_program_notes_done_by_idx on lost_program_notes (done_by) where done_by is not null;
alter table lost_program_notes enable row level security;
alter table lost_program_notes force row level security;
create policy org_isolation on lost_program_notes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on lost_program_notes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on lost_program_notes as permissive for select to nexgile_backup using (true);
create policy area_limit on lost_program_notes as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

-- A rule that rests on what somebody saw: ref_id is the screen, quote what was seen there.
alter table requirement_sources drop constraint requirement_sources_kind_check;
alter table requirement_sources add constraint requirement_sources_kind_check
  check (kind in ('knowledge', 'web', 'attachment', 'work_item', 'comment', 'statement', 'code', 'open_point', 'conclusion', 'frame', 'change', 'ticket', 'config_row', 'measurement', 'shared', 'observation')) not valid;
alter table requirement_sources validate constraint requirement_sources_kind_check;

-- The pictures of a screen.
alter table spec_attachments drop constraint spec_attachments_target_type_check;
alter table spec_attachments add constraint spec_attachments_target_type_check check (target_type in ('document', 'comment', 'work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point', 'program_screen')) not valid;
alter table spec_attachments validate constraint spec_attachments_target_type_check;
alter table spec_attachments drop constraint spec_attachments_check;
alter table spec_attachments add constraint spec_attachments_check check ((target_type in ('work_item', 'test_case', 'test_execution', 'test_bug', 'control_proof', 'closing_point', 'program_screen')) = (document_id is null)) not valid;
alter table spec_attachments validate constraint spec_attachments_check;
