-- IMP-7 (#1030): oddities that customers rely on (apps/platform-api/src/specs/open-points/oddities.ts,
-- docs/specs/oddities.md). What the product does and looks wrong is an open point: of the kind `behaviour` (0259) when a
-- rule of a feature says it, of the new kind `oddity` when none does. Both are kept, to be fixed, or unknown (`verdict`).
--
-- relied_on_by: who relies on it, in the team's words. test_item_id: the work item that holds how it behaves with a test.
-- `due_on` of a decided one: until when it is kept, or by when it is fixed.
--
-- open_point_code: the files of an oddity, with the lines and their words as they were when somebody named them
-- (credentials masked); a whole file has no lines. repository_id: the project's connection; null once it was taken away.
--
-- Expand only.
alter table open_points
  add column relied_on_by text,
  add column test_item_id uuid;
alter table open_points drop constraint open_points_kind_check;
alter table open_points add constraint open_points_kind_check check (kind in ('contradiction', 'assumption', 'behaviour', 'oddity')) not valid;
alter table open_points validate constraint open_points_kind_check;
alter table open_points drop constraint open_points_behaviour_check;
alter table open_points add constraint open_points_behaviour_check check (
  (kind = 'behaviour') = (rule_text is not null) and (rule_text is null) = (rule_key is null) and (rule_text is null) = (evidence_keys is null)
  and (kind = 'behaviour' or (rule_id is null and rule_ref is null and wording_suggestion_id is null))
  and (kind in ('behaviour', 'oddity') or (verdict is null and bug_id is null and relied_on_by is null and test_item_id is null))
  and char_length(rule_ref) between 1 and 80 and char_length(rule_text) between 1 and 4000 and rule_key ~ '^[0-9a-f]{64}$'
  and cardinality(evidence_keys) <= 50 and verdict in ('keep', 'fix', 'unknown') and char_length(relied_on_by) between 1 and 1000
  and (kind not in ('behaviour', 'oddity') or (state = 'decided') = coalesce(verdict in ('keep', 'fix'), false))
) not valid;
alter table open_points validate constraint open_points_behaviour_check;
alter table open_points add constraint open_points_test_item_fkey
  foreign key (org_id, test_item_id) references work_items (org_id, id) on delete set null (test_item_id) not valid;
alter table open_points validate constraint open_points_test_item_fkey;

alter table open_point_events drop constraint open_point_events_event_check;
alter table open_point_events add constraint open_point_events_event_check
  check (event in ('created', 'accepted', 'edited', 'assigned', 'due', 'linked', 'unlinked', 'comment', 'decided', 'confirmed', 'wrong', 'dismissed', 'reopened', 'keep', 'fix', 'unknown', 'bug', 'wording', 'test')) not valid;
alter table open_point_events validate constraint open_point_events_event_check;

create table open_point_code (
  org_id uuid not null references organizations (id) on delete cascade,
  project_id uuid not null,
  point_id uuid not null,
  position smallint not null check (position between 1 and 10),
  repository_id uuid,
  repository text not null check (char_length(repository) between 1 and 512),
  path text not null check (char_length(path) between 1 and 1024),
  line_from integer check (line_from >= 1),
  line_to integer check (line_to >= line_from),
  commit_sha text check (commit_sha ~ '^([0-9a-f]{40}|[0-9a-f]{64})$'),
  lines text check (char_length(lines) between 1 and 5000),
  created_at timestamptz not null default now(),
  primary key (org_id, point_id, position),
  check ((line_from is null) = (line_to is null) and (line_from is not null or lines is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, point_id) references open_points (org_id, id) on delete cascade,
  foreign key (org_id, repository_id) references spec_project_repositories (org_id, id) on delete set null (repository_id)
);
create index open_point_code_project_idx on open_point_code (org_id, project_id);
create index open_point_code_place_idx on open_point_code (org_id, repository_id, path) where repository_id is not null;
alter table open_point_code enable row level security;
alter table open_point_code force row level security;
create policy org_isolation on open_point_code
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on open_point_code as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on open_point_code as permissive for select to nexgile_backup using (true);
create policy area_limit on open_point_code as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
