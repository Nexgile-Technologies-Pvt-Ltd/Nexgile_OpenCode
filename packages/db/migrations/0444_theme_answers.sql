-- FDB-2 (#1924): what should happen with a feedback theme, as a person decided it
-- (apps/platform-api/src/feedback/answers.ts, docs/specs/feedback.md#what-should-happen).
--
-- feedback_theme_answers: one row for each decision, never changed but for how it ended. `answer`: `raise` (the work item
-- `work_item_id` is urgent now, and the person who has it was told why), `fix` (`work_item_id` is built now; `asked`: the
-- person may not start Cowork, so somebody who may was asked to), `write` (the spec `spec_id` was made from the theme),
-- `not_now` with a reason and `look_again_on`, the UTC day on which the question is open again. `suggested` is what the agent
-- would have done then (null: it had said nothing yet).
--
-- The one that counts has no `ended_at`, and a theme has at most one: another decision ends it, and so does the day of a
-- `not_now` (`returned`). A work item or a spec that is deleted leaves the decision, without what it named.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their theme, project and organisation. Expand only.

create table feedback_theme_answers (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  theme_id uuid not null,
  answer text not null check (answer in ('raise', 'fix', 'write', 'not_now')),
  reason text check (char_length(reason) between 1 and 1000),
  look_again_on date,
  work_item_id uuid,
  spec_id uuid,
  asked boolean not null default false,
  suggested text check (suggested in ('raise', 'fix', 'write', 'not_now')),
  decided_by uuid references users(id) on delete set null,
  decided_at timestamptz not null default now(),
  ended_at timestamptz,
  returned boolean not null default false,
  unique (org_id, id),
  check ((answer = 'not_now') = (look_again_on is not null)),
  check (answer <> 'not_now' or reason is not null),
  check (work_item_id is null or answer in ('raise', 'fix')),
  check (spec_id is null or answer = 'write'),
  check (not asked or answer = 'fix'),
  check (not returned or (answer = 'not_now' and ended_at is not null)),
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete set null (work_item_id),
  foreign key (org_id, spec_id) references specs (org_id, id) on delete set null (spec_id)
);
-- The decision that counts: one for each theme.
create unique index feedback_theme_answers_current_key on feedback_theme_answers (org_id, theme_id) where ended_at is null;
-- A theme's decisions, newest first.
create index feedback_theme_answers_theme_idx on feedback_theme_answers (org_id, theme_id, decided_at desc, id desc);
create index feedback_theme_answers_project_idx on feedback_theme_answers (org_id, project_id);
create index feedback_theme_answers_work_item_idx on feedback_theme_answers (org_id, work_item_id) where work_item_id is not null;
create index feedback_theme_answers_spec_idx on feedback_theme_answers (org_id, spec_id) where spec_id is not null;
create index feedback_theme_answers_decided_by_idx on feedback_theme_answers (decided_by) where decided_by is not null;
-- Those whose day has come, for the worker.
create index feedback_theme_answers_again_idx on feedback_theme_answers (look_again_on) where answer = 'not_now' and ended_at is null;
alter table feedback_theme_answers enable row level security;
alter table feedback_theme_answers force row level security;
create policy org_isolation on feedback_theme_answers
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_answers as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_answers as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_theme_answers as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
