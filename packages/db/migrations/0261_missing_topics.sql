-- SCP-12: the topics a project's documents should speak of, and which of them are missing
-- (apps/platform-api/src/specs/topics/, docs/specs/missing-topics.md).
--
-- The topics themselves are part of the product (`PROJECT_TOPICS` of `@nexgile/spec-model/topic-catalogue`).
--
-- organization_topics: the topics an organisation added. content is the topic in its words (name, question, two
-- examples, the kinds of system it matters for, words to look for), checked by the API. revision counts the changes, so
-- that two people who edit one at once do not overwrite each other.
--
-- project_topic_checks: one row per project: the kinds of system it is, and when its topics were last checked. The agent
-- names the kinds until a person chooses them (systems_by): then it keeps to them. checked_by is the person whose agent
-- made the check.
--
-- project_topics: one row per project and topic, once somebody said something about it. topic is the product's name of the
-- topic (`accessibility`), or the id of an organization_topics row. finding is what the agent found last, with a note and
-- the places that prove it: documentId and quote of each, the words as the document has them; where they stand is worked out when
-- they are read, since documents change. excluded_* is a person's word that the topic does not matter here: later checks
-- leave it alone. point_id is the open point that somebody made of a missing topic.
--
-- People become null when they are deleted. Tenant convention: org_id, row-level security enabled and forced, the
-- org_isolation, platform_roles and backup_read policies, keys starting with org_id. Rows go with their project.
-- Expand only.

create table organization_topics (
  id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  content jsonb not null check (jsonb_typeof(content) = 'object' and octet_length(content::text) <= 16384),
  revision integer not null default 1 check (revision >= 1),
  created_by uuid references users(id) on delete set null,
  updated_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, id)
);
create index organization_topics_created_by_idx on organization_topics (created_by) where created_by is not null;
create index organization_topics_updated_by_idx on organization_topics (updated_by) where updated_by is not null;
alter table organization_topics enable row level security;
alter table organization_topics force row level security;
create policy org_isolation on organization_topics
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on organization_topics as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on organization_topics as permissive for select to nexgile_backup using (true);

create table project_topic_checks (
  org_id uuid not null,
  project_id uuid not null,
  systems text[] not null check (
    cardinality(systems) between 1 and 7
    and systems <@ array['web_shop', 'internal_tool', 'api', 'batch', 'mobile_app', 'data_platform', 'machine_control']
  ),
  systems_by uuid references users(id) on delete set null,
  systems_at timestamptz,
  checked_by uuid references users(id) on delete set null,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id),
  check (systems_by is null or systems_at is not null),
  check (checked_by is null or checked_at is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index project_topic_checks_systems_by_idx on project_topic_checks (systems_by) where systems_by is not null;
create index project_topic_checks_checked_by_idx on project_topic_checks (checked_by) where checked_by is not null;
alter table project_topic_checks enable row level security;
alter table project_topic_checks force row level security;
create policy org_isolation on project_topic_checks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_topic_checks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_topic_checks as permissive for select to nexgile_backup using (true);

create table project_topics (
  org_id uuid not null,
  project_id uuid not null,
  topic text not null check (topic ~ '^[a-z0-9][a-z0-9_-]{0,59}$'),
  finding text check (finding in ('covered', 'partly', 'missing', 'not_relevant')),
  note text check (char_length(note) between 1 and 1000),
  places jsonb not null default '[]' check (jsonb_typeof(places) = 'array' and jsonb_array_length(places) <= 5 and octet_length(places::text) <= 65536),
  checked_by uuid references users(id) on delete set null,
  checked_at timestamptz,
  excluded_reason text check (char_length(excluded_reason) between 1 and 500),
  excluded_by uuid references users(id) on delete set null,
  excluded_at timestamptz,
  point_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, project_id, topic),
  check ((finding is null) = (checked_at is null)),
  check (finding is not null or (note is null and checked_by is null and places = '[]')),
  check ((excluded_reason is null) = (excluded_at is null)),
  check (excluded_by is null or excluded_at is not null),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete set null (point_id)
);
create index project_topics_topic_idx on project_topics (org_id, topic);
create index project_topics_point_idx on project_topics (org_id, point_id) where point_id is not null;
create index project_topics_checked_by_idx on project_topics (checked_by) where checked_by is not null;
create index project_topics_excluded_by_idx on project_topics (excluded_by) where excluded_by is not null;
alter table project_topics enable row level security;
alter table project_topics force row level security;
create policy org_isolation on project_topics
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_topics as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_topics as permissive for select to nexgile_backup using (true);
