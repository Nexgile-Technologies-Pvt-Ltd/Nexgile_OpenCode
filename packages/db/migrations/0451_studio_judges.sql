-- QUA-1 (#2041): the library of judges of Studio (apps/platform-api/src/studio/judges, docs/agents/judges.md): who says whether an answer is
-- good, written once for all projects, and how often a judge finds what people find.
--
-- studio_judges: one judge that the organisation wrote. `name` is that of its file in every project, `judges/<name>.yaml`, and never changes.
-- `version` is the newest one. The judges that come with the program have no row: `ready` names them in the two last tables.
--
-- studio_judge_versions: each version that somebody wrote. `file` is the whole file as a project gets it. `title`, `about` and `counts_as`,
-- `least`, `most` and `good_from` (how it counts) are what a list and a comparison need of it, so nobody reads 1,000 files for them.
-- Which version a project has stands in the file of the project.
--
-- studio_judge_answers: an answer that people mark, to compare the judge with them. Its text and what the agent was given, told and had read
-- is `content_encrypted`, and what the list shows of it, its name and its first words, is `about_encrypted`, both with the organisation's
-- key: a letter may be about a person. `bytes`: what the texts take together. `marked_on`: how the judge counted when the mark was given; a
-- mark counts only on this scale.
--
-- studio_judge_measurements: a connected Runtime let the judge look at the answers with a mark. It is an order for the Runtime
-- (studio_runtime_orders) and has the same id. The order goes after 30 days, and the numbers stay. `results`: what the judge said to each
-- answer, by the id of the answer and in the order of the times, as numbers alone. The reasons can quote the answers, so they are encrypted.
-- `compared`, `agreed`: answers with a mark and a result, and those where both found the same. They are counted again when somebody gives
-- another mark. `state` is null as long as the order is open.
--
-- studio_runtime_orders.kind: a third kind of order, `judge`.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and guest_limit policies,
-- keys and indexes starting with org_id. Expand only: four new tables, and a check that takes one word more.
create table studio_judges (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null check (name ~ '^[a-z0-9][a-z0-9-]{0,99}$'),
  version integer not null check (version between 1 and 10000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  unique (org_id, name)
);
alter table studio_judges enable row level security;
alter table studio_judges force row level security;
create policy org_isolation on studio_judges
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_judges as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_judges as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_judges as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_judge_versions (
  org_id uuid not null,
  judge_id uuid not null,
  version integer not null check (version between 1 and 10000),
  title text not null check (length(title) between 1 and 200),
  about text not null check (length(about) <= 5000),
  file text not null check (octet_length(file) <= 1048576),
  counts_as text not null check (counts_as in ('yes_no', 'percent', 'points', 'levels', 'program')),
  least smallint not null check (least between 0 and 1),
  most smallint not null check (most between 1 and 100),
  good_from smallint not null check (good_from between 0 and 100),
  -- what is new in it
  note text not null default '' check (length(note) <= 500),
  written_by uuid references users(id) on delete set null,
  written_at timestamptz not null,
  primary key (org_id, judge_id, version),
  foreign key (org_id, judge_id) references studio_judges (org_id, id) on delete cascade
);
alter table studio_judge_versions enable row level security;
alter table studio_judge_versions force row level security;
create policy org_isolation on studio_judge_versions
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_judge_versions as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_judge_versions as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_judge_versions as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_judge_answers (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  judge_id uuid,
  ready text check (ready in ('follows-instructions', 'rests-on-sources', 'answers-question', 'tone', 'same-meaning', 'complete', 'harmful')),
  about_encrypted bytea not null check (octet_length(about_encrypted) <= 16384),
  content_encrypted bytea not null check (octet_length(content_encrypted) <= 6291456),
  bytes integer not null check (bytes >= 0),
  mark smallint check (mark between 0 and 100),
  marked_on text check (marked_on ~ '^(yes_no|percent|(points|levels):[0-9]{1,2})$'),
  marked_by uuid references users(id) on delete set null,
  marked_at timestamptz,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, id),
  check ((judge_id is null) <> (ready is null)),
  check ((mark is null) = (marked_on is null)),
  check ((mark is null) = (marked_at is null)),
  foreign key (org_id, judge_id) references studio_judges (org_id, id) on delete cascade
);
create index studio_judge_answers_judge on studio_judge_answers (org_id, judge_id, ready, id);
alter table studio_judge_answers enable row level security;
alter table studio_judge_answers force row level security;
create policy org_isolation on studio_judge_answers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_judge_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_judge_answers as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_judge_answers as restrictive for select to nexgile_app using ((select public.guest_open()));

create table studio_judge_measurements (
  org_id uuid not null references organizations(id) on delete cascade,
  id uuid not null,
  judge_id uuid,
  ready text check (ready in ('follows-instructions', 'rests-on-sources', 'answers-question', 'tone', 'same-meaning', 'complete', 'harmful')),
  version integer not null check (version between 1 and 10000),
  project_id uuid,
  runtime text not null check (length(runtime) between 1 and 100),
  area text not null check (area ~ '^[a-z][a-z0-9-]{0,62}$'),
  times smallint not null check (times between 1 and 10),
  answers integer not null check (answers >= 1),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  state text check (state in ('done', 'failed', 'stopped')),
  message text check (length(message) <= 2000),
  ended_at timestamptz,
  model text check (length(model) <= 2048),
  cost_usd numeric check (cost_usd >= 0),
  results jsonb check (jsonb_typeof(results) = 'object' and octet_length(results::text) <= 1048576),
  reasons_encrypted bytea check (octet_length(reasons_encrypted) <= 17825792),
  compared integer not null default 0 check (compared >= 0),
  agreed integer not null default 0 check (agreed between 0 and compared),
  primary key (org_id, id),
  check ((judge_id is null) <> (ready is null)),
  check ((state is null) = (ended_at is null)),
  foreign key (org_id, judge_id) references studio_judges (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references studio_projects (org_id, id) on delete set null (project_id)
);
create index studio_judge_measurements_judge on studio_judge_measurements (org_id, judge_id, ready, version, id desc);
create index studio_judge_measurements_project on studio_judge_measurements (org_id, project_id) where project_id is not null;
alter table studio_judge_measurements enable row level security;
alter table studio_judge_measurements force row level security;
create policy org_isolation on studio_judge_measurements
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on studio_judge_measurements as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on studio_judge_measurements as permissive for select to nexgile_backup using (true);
create policy guest_limit on studio_judge_measurements as restrictive for select to nexgile_app using ((select public.guest_open()));

alter table studio_runtime_orders drop constraint studio_runtime_orders_kind_check;
alter table studio_runtime_orders add constraint studio_runtime_orders_kind_check check (kind in ('try', 'tests', 'judge')) not valid;
alter table studio_runtime_orders validate constraint studio_runtime_orders_kind_check;
