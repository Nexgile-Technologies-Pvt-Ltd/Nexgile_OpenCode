-- SCP-14: the goals of a project, the requirements that serve them, and what became of those when a goal changed
-- (apps/platform-api/src/specs/goals/, docs/specs/goals.md).
--
-- project_goals: a goal that a product document writes with an ID (`GOAL-3: Clinics can order by phone`), as it was read
-- last. number is the ID, and stays when the words change. gone_at is set while no document has it; words are its last
-- ones then. The rows follow the documents in the transaction that stores a text.
--
-- goal_changes: what became of a goal, with the date and who wrote it; was is null for a new goal, now for one that is
-- gone. What one person types within an hour is one change, so the first and the last words of it stand here. reason is
-- what somebody writes about it afterwards.
--
-- requirement_goals: a requirement of a requirements document serves a goal. It stands beside the text, as
-- requirement_scope (migration 0284) does, and follows the requirement in the same way (anchor, anchor_text,
-- anchor_gone_at). The agent proposes a link (`proposed`, with its reason) and a person accepts or declines it; a declined
-- one stays, so that it is not proposed again. goal_words are the goal's words when a person last said that the
-- requirement serves it: when the goal has others now, or is gone, the requirement is listed under "Goal changed" until
-- somebody decides. outcome is that decision where it is not "keep": `change` (the requirement needs another text;
-- outcome_sha is its text of then) or `drop` (it is "not now" on the Scope board; importance_before is what stood there,
-- kept_items the open work items somebody keeps although they are only for dropped requirements).
--
-- There is no unique key on a place and its goal: an undo can bring two rows back to one requirement, and storing a text
-- must never fail for that. Writers hold the document's row. People become null when they are deleted. Tenant convention:
-- org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies, area_limit
-- for people with a part of the project only (they see the links of its documents, so that those follow what they write,
-- and no goal), indexes starting with org_id. Rows go with their project and document.
-- Expand only.

create table project_goals (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  number integer not null check (number between 1 and 999999),
  words text not null check (char_length(words) between 1 and 2000),
  document_id uuid,
  gone_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, project_id, number),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete set null (document_id)
);
create index project_goals_document_idx on project_goals (org_id, document_id) where document_id is not null;
alter table project_goals enable row level security;
alter table project_goals force row level security;
create policy org_isolation on project_goals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on project_goals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on project_goals as permissive for select to nexgile_backup using (true);
create policy area_limit on project_goals as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table goal_changes (
  id uuid primary key,
  org_id uuid not null,
  project_id uuid not null,
  goal_id uuid not null,
  was text check (char_length(was) between 1 and 2000),
  now text check (char_length(now) between 1 and 2000),
  changed_by uuid references users(id) on delete set null,
  changed_at timestamptz not null default now(),
  reason text check (char_length(reason) between 1 and 1000),
  reason_by uuid references users(id) on delete set null,
  reason_at timestamptz,
  created_at timestamptz not null default now(),
  check (was is not null or now is not null),
  check ((reason is null) = (reason_at is null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, goal_id) references project_goals (org_id, id) on delete cascade
);
create index goal_changes_goal_idx on goal_changes (org_id, goal_id, created_at desc);
create index goal_changes_project_idx on goal_changes (org_id, project_id);
create index goal_changes_changed_by_idx on goal_changes (changed_by) where changed_by is not null;
create index goal_changes_reason_by_idx on goal_changes (reason_by) where reason_by is not null;
alter table goal_changes enable row level security;
alter table goal_changes force row level security;
create policy org_isolation on goal_changes
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on goal_changes as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on goal_changes as permissive for select to nexgile_backup using (true);
create policy area_limit on goal_changes as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table requirement_goals (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  document_id uuid not null,
  anchor text not null check (char_length(anchor) between 1 and 200),
  anchor_text text not null default '' check (char_length(anchor_text) <= 1000),
  anchor_gone_at timestamptz,
  goal_id uuid not null,
  status text not null check (status in ('proposed', 'accepted', 'declined')),
  source text not null check (source in ('agent', 'person')),
  reason text not null default '' check (char_length(reason) <= 500),
  goal_words text check (char_length(goal_words) between 1 and 2000),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz,
  outcome text check (outcome in ('change', 'drop')),
  outcome_sha text check (outcome_sha ~ '^[0-9a-f]{64}$'),
  importance_before text check (importance_before in ('must', 'should', 'could', 'not_now', 'unsorted')),
  kept_items uuid[] not null default '{}' check (cardinality(kept_items) <= 500),
  check ((status = 'accepted') = (goal_words is not null)),
  check ((status = 'proposed') = (decided_at is null)),
  check (outcome is null or status = 'accepted'),
  check ((outcome is not distinct from 'change') = (outcome_sha is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, goal_id) references project_goals (org_id, id) on delete cascade
);
create index requirement_goals_document_idx on requirement_goals (org_id, document_id);
create index requirement_goals_project_idx on requirement_goals (org_id, project_id);
create index requirement_goals_goal_idx on requirement_goals (org_id, goal_id);
create index requirement_goals_created_by_idx on requirement_goals (created_by) where created_by is not null;
create index requirement_goals_decided_by_idx on requirement_goals (decided_by) where decided_by is not null;
alter table requirement_goals enable row level security;
alter table requirement_goals force row level security;
create policy org_isolation on requirement_goals
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on requirement_goals as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on requirement_goals as permissive for select to nexgile_backup using (true);
create policy area_limit on requirement_goals as restrictive for select to nexgile_app
  using ((select public.area_open()) or document_id in (select public.area_documents()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
