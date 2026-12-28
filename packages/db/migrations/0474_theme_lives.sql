-- FDB-3 (#1925): a feedback theme that is live, and the people who are told so once
-- (apps/platform-api/src/feedback/live.ts and tell.ts, docs/specs/feedback.md#when-it-is-live).
--
-- feedback_theme_lives: one row for each time a theme became live. `live_at` since when, `source` what says so: a `release`
-- that has every work item of the theme as Done, a `person` (`marked_by`), or a `merge` (only for a theme that was reported
-- again after its pull requests were merged: such a row is ended from the start). `version`: the name of the release, or
-- what the person named. The one that counts has no `ended_at`, and a theme has at most one: it ends when somebody reports
-- it again on a version that has it (`came_back`, with the first report `back_item_id`, `back_at` and the newest version
-- named), when a person says that it is not live (`taken_back`), or when the work is not finished or not released after all
-- (`undone`). `goes_out_at`: the message goes out by itself then, where the project allows it.
-- `subject`, `words`, `told_by`, `told_at`, `by_itself`: what was sent last. The words are the team's own.
--
-- feedback_told: one row for each person who is told of it: by one email (`channel` `email`), or in Nexgile (`app`, with
-- `user_id`). `state`: an email is `waiting`, `sending`, then `sent`, `failed` (`problem`: why) or `stopped` (the person
-- wants no message, or their address was deleted before). A row whose email had not gone out when the theme stopped being
-- live is deleted: the person was told nothing. No address is in it: it stands on the feedback itself, until 90 days after
-- the message (`forgotten_at`).
--
-- feedback_told_items: the reports each of them is an answer to. `whole`: the report stands in the theme; else it is only
-- quoted there, and what else it asks for is answered by another theme. A report is answered once for a theme, and as a
-- whole only once, also when it moves to another theme.
--
-- feedback_forms.tell_by_itself: the project lets the message go out without a person who presses Send.
-- feedback_theme_answers.returned: also for another answer than Not now, when the theme came back after it.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles, backup_read and
-- area_limit policies, indexes starting with org_id. Rows go with their theme, project and organisation. Expand only:
-- three new tables, one column with a default, a wider check.

create table feedback_theme_lives (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  theme_id uuid not null,
  live_at timestamptz not null,
  source text not null check (source in ('release', 'merge', 'person')),
  release_id uuid,
  version text check (char_length(version) between 1 and 400),
  marked_by uuid references users(id) on delete set null,
  made_at timestamptz not null default now(),
  goes_out_at timestamptz,
  subject text check (char_length(subject) between 1 and 200),
  words text check (char_length(words) between 1 and 4000),
  told_by uuid references users(id) on delete set null,
  told_at timestamptz,
  by_itself boolean not null default false,
  ended_at timestamptz,
  ended text check (ended in ('came_back', 'taken_back', 'undone')),
  back_item_id uuid,
  back_at timestamptz,
  back_version text check (char_length(back_version) between 1 and 400),
  unique (org_id, id),
  check ((ended is null) = (ended_at is null)),
  check ((ended is not distinct from 'came_back') = (back_at is not null)),
  check (told_at is null or (subject is not null and words is not null)),
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, release_id) references spec_releases (org_id, id) on delete set null (release_id),
  foreign key (org_id, back_item_id) references feedback_items (org_id, id) on delete set null (back_item_id)
);
-- The one that counts: one for each theme.
create unique index feedback_theme_lives_current_key on feedback_theme_lives (org_id, theme_id) where ended_at is null;
-- A theme's lives, the newest first.
create index feedback_theme_lives_theme_idx on feedback_theme_lives (org_id, theme_id, made_at desc, id desc);
create index feedback_theme_lives_project_idx on feedback_theme_lives (org_id, project_id, told_at);
create index feedback_theme_lives_release_idx on feedback_theme_lives (org_id, release_id) where release_id is not null;
create index feedback_theme_lives_back_item_idx on feedback_theme_lives (org_id, back_item_id) where back_item_id is not null;
create index feedback_theme_lives_marked_by_idx on feedback_theme_lives (marked_by) where marked_by is not null;
create index feedback_theme_lives_told_by_idx on feedback_theme_lives (told_by) where told_by is not null;
alter table feedback_theme_lives enable row level security;
alter table feedback_theme_lives force row level security;
create policy org_isolation on feedback_theme_lives
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_theme_lives as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_theme_lives as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_theme_lives as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table feedback_told (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  live_id uuid not null,
  channel text not null check (channel in ('email', 'app')),
  user_id uuid references users(id) on delete set null,
  state text not null check (state in ('waiting', 'sending', 'sent', 'failed', 'stopped')),
  problem text check (problem in ('refused', 'bounced', 'blocked')),
  asked_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  forgotten_at timestamptz,
  unique (org_id, id),
  check (channel = 'app' or user_id is null),
  check (channel = 'email' or state = 'sent'),
  foreign key (org_id, live_id) references feedback_theme_lives (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index feedback_told_live_idx on feedback_told (org_id, live_id);
create index feedback_told_project_idx on feedback_told (org_id, project_id);
create index feedback_told_user_idx on feedback_told (user_id) where user_id is not null;
-- Those whose addresses are to be deleted, for the worker.
create index feedback_told_forget_idx on feedback_told (changed_at) where channel = 'email' and state in ('sent', 'failed', 'stopped') and forgotten_at is null;
alter table feedback_told enable row level security;
alter table feedback_told force row level security;
create policy org_isolation on feedback_told
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_told as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_told as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_told as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

create table feedback_told_items (
  told_id uuid not null,
  item_id uuid not null,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  theme_id uuid not null,
  whole boolean not null,
  primary key (told_id, item_id),
  foreign key (org_id, told_id) references feedback_told (org_id, id) on delete cascade,
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, item_id) references feedback_items (org_id, id) on delete cascade,
  foreign key (org_id, theme_id) references feedback_themes (org_id, id) on delete cascade
);
-- A report is answered once for a theme, and as a whole only once.
create unique index feedback_told_items_theme_key on feedback_told_items (org_id, theme_id, item_id);
create unique index feedback_told_items_whole_key on feedback_told_items (org_id, item_id) where whole;
create index feedback_told_items_item_idx on feedback_told_items (org_id, item_id);
create index feedback_told_items_told_idx on feedback_told_items (org_id, told_id);
create index feedback_told_items_project_idx on feedback_told_items (org_id, project_id);
alter table feedback_told_items enable row level security;
alter table feedback_told_items force row level security;
create policy org_isolation on feedback_told_items
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on feedback_told_items as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on feedback_told_items as permissive for select to nexgile_backup using (true);
create policy area_limit on feedback_told_items as restrictive for select to nexgile_app
  using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]));

alter table feedback_forms add column tell_by_itself boolean not null default false;

alter table feedback_theme_answers drop constraint feedback_theme_answers_check5;
alter table feedback_theme_answers add constraint feedback_theme_answers_returned_check check (not returned or ended_at is not null) not valid;
alter table feedback_theme_answers validate constraint feedback_theme_answers_returned_check;
