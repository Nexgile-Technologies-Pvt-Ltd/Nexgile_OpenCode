-- FDB-1 (#1923): what a feedback theme is, as the agent sees it: known, new, a bug, back again, or not clear
-- (apps/platform-api/src/feedback/verdicts.ts, docs/specs/feedback.md#what-a-theme-is).
--
-- feedback_theme_verdicts: the newest row of a theme (`made_at`, then `id`) is what counts, the older ones are its
-- history. `verdict`: `known_gap` (a requirement or a work item asks for it; `against`: a requirement says the
-- opposite, so it was decided against), `new_wish` (nothing asks for it), `bug` (a requirement says otherwise),
-- `back_again` (it was finished and live, and is reported again: `back_days` after it went live, on `back_version`),
-- `not_clear` with the one question that would settle it. `sentence` says why, in one or two sentences, `answer` which
-- of the four answers it would take. `source`: `rule` when the server saw it in the dates and links, without a model,
-- `agent` for the answer of the agent job `job_id` (null once its record is gone).
--
-- `rests_on` names the requirements, work items and releases it rests on, by id only: their names are read when it is
-- shown, so nobody reads the name of something they may not open. `read` holds what was read, as numbers. `facts` is a
-- digest of what the server knew of the theme then, `links` of the part about the linked work items and specs, `rests` of what
-- the things in `rests_on` said: while `facts` and `rests` stay the same there is nothing to work out again. `checked_at` is
-- when the same answer was last found again.
--
-- Nothing here changes a requirement, a work item or the theme. Tenant convention: org_id, row-level security enabled
-- and forced, the org_isolation, platform_roles, backup_read and area_limit policies, indexes starting with org_id.
-- Rows go with their theme, project and organisation. Expand only.

create table feedback_theme_verdicts (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  theme_id uuid not null,
  verdict text not null check (verdict in ('known_gap', 'new_wish', 'bug', 'back_again', 'not_clear')),
  against boolean not null default false,
  sentence text not null check (char_length(sentence) between 1 and 600),
  question text check (char_length(question) between 1 and 300),
  answer text not null check (answer in ('raise', 'fix', 'write', 'not_now')),
  back_days integer check (back_days >= 0),
  back_version text check (char_length(back_version) between 1 and 100),
  rests_on jsonb not null default '[]'::jsonb check (jsonb_typeof(rests_on) = 'array' and jsonb_array_length(rests_on) <= 10 and octet_length(rests_on::text) <= 8192),
  read jsonb not null default '{}'::jsonb check (jsonb_typeof(read) = 'object' and octet_length(read::text) <= 2048),
  facts text not null check (facts ~ '^[0-9a-f]{64}$'),
  links text not null check (links ~ '^[0-9a-f]{64}$'),
  rests text not null check (rests ~ '^[0-9a-f]{64}$'),
  source text not null check (source in ('agent', 'rule')),
  job_id uuid,
  asked_by uuid references users(id) on delete set null,
  made_at timestamptz not null default now(),
  checked_at timestamptz not null default now(),
  unique (org_id, id),
  check (not against or verdict = 'known_gap'),
  check ((verdict = 'not_clear') = (question is not null)),
  check ((verdict = 'back_again') = (back_days is not null)),
  check (back_version is null or verdict = 'back_again'),
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
-- A theme's verdicts, newest first: what counts, and its history.
create index feedback_theme_verdicts_theme_idx on feedback_theme_verdicts (org_id, theme_id, made_at desc, id desc);
-- Which themes rest on a document whose text changed, and what goes with a project.
create index feedback_theme_verdicts_project_idx on feedback_theme_verdicts (org_id, project_id);
create index feedback_theme_verdicts_asked_by_idx on feedback_theme_verdicts (asked_by) where asked_by is not null;
alter table feedback_theme_verdicts enable row level security;
alter table feedback_theme_verdicts force row level security;
create policy org_isolation on feedback_theme_verdicts
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_verdicts as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_verdicts as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_theme_verdicts as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));
