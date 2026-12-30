-- SWI-1 (#2271): each automation is offered at the moment when it would have helped (apps/platform-api/src/automations/offers,
-- docs/specs/automations.md#offered-at-the-right-moment).
--
-- automation_offers: what became of an offer, once for each project: one answer counts for everybody. number goes up with each
-- answer, so that somebody who answers an older one is told. quiet_until: when "Not now" is over. run_ids: the runs that
-- switching it on, or trying it, began at once, for the person who pressed it (closed_at: they have seen enough of it).
--
-- automation_offer_views: which offers a person has seen in a project, and since when they know the project. Nobody gets more
-- than one new offer a day, and none in the first ten minutes.
--
-- automation_chances: what an automation that is off would have done: a push to the main branch that changed files which pages
-- name. The ids and the count of it, never a path. Kept for 90 days, as the runs of automations are.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read policies,
-- area_limit (these belong to the whole project), and own_only for what a person has seen. Expand only: three new tables.
create table automation_offers (
  org_id uuid not null,
  project_id uuid not null,
  offer text not null check (char_length(offer) between 1 and 40),
  number integer not null default 0 check (number >= 0),
  answer text check (answer in ('yes', 'not_now', 'never')),
  answered_by uuid references users(id) on delete set null,
  answered_at timestamptz,
  quiet_until timestamptz,
  tried_by uuid references users(id) on delete set null,
  tried_at timestamptz,
  run_ids uuid[] not null default '{}' check (cardinality(run_ids) <= 50),
  closed_at timestamptz,
  primary key (org_id, project_id, offer),
  check ((answer is null) = (answered_at is null)),
  check ((answer is not distinct from 'not_now') = (quiet_until is not null)),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index automation_offers_answered_by_idx on automation_offers (answered_by) where answered_by is not null;
create index automation_offers_tried_by_idx on automation_offers (tried_by) where tried_by is not null;

create table automation_offer_views (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  since timestamptz not null,
  -- the number that each offer had when it was shown first: {"sort": 0}
  shown jsonb not null default '{}' check (jsonb_typeof(shown) = 'object' and octet_length(shown::text) <= 1024),
  offered_at timestamptz,
  primary key (org_id, project_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index automation_offer_views_user_idx on automation_offer_views (user_id, org_id);

create table automation_chances (
  org_id uuid not null,
  project_id uuid not null,
  line text not null check (char_length(line) between 1 and 40),
  ref text not null check (char_length(ref) between 1 and 200),
  at timestamptz not null,
  facts jsonb not null check (jsonb_typeof(facts) = 'object' and octet_length(facts::text) <= 1024),
  primary key (org_id, project_id, line, ref),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade
);
create index automation_chances_at_idx on automation_chances (org_id, project_id, line, at desc);
create index automation_chances_old_idx on automation_chances (at);

do $$
declare
  of_table text;
begin
  foreach of_table in array array['automation_offers', 'automation_offer_views', 'automation_chances'] loop
    execute format('alter table %I enable row level security', of_table);
    execute format('alter table %I force row level security', of_table);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, of_table);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', of_table);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', of_table);
    execute format('create policy area_limit on %1$I as restrictive for select to nexgile_app using ((select public.area_open()) or project_id <> all ((select array(select public.area_projects()))::uuid[]))', of_table);
  end loop;
end
$$;
create policy own_only on automation_offer_views as restrictive for all to nexgile_app
  using (coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid)
  with check (coalesce(current_setting('app.user_id', true), '') = '' or user_id = nullif(current_setting('app.user_id', true), '')::uuid);
