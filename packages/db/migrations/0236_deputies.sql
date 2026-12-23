-- SGN-8 (#1082): somebody stands in for a person from one day to another (apps/platform-api/src/specs/deputies/,
-- docs/specs/deputies.md).
--
-- person_deputies: `deputy_user_id` may act for `user_id` from `starts_at` until before `ends_at`: approve in their steps,
-- and be told what they are asked. The days are the person's, in their time zone; the two moments are those days'
-- first and last, worked out when the row is written, and they alone decide. `project_ids`: only in these projects (an id
-- without a project names none any more); null: in all of them. `set_by`: who wrote it, the person or an Owner or Admin.
-- Nothing has to run when the last day is over. Rows go with either person's membership or account.
--
-- spec_phase_approvals.for_user_id: the person an approval was given for by their deputy (`user_id`), and `as_deputy`,
-- which stays when that person's account goes. A guest sees the name of both, as of everybody who approved what they may
-- see (`guest_people`). spec_phase_reopens.for_user_id: the same of a phase a deputy sent back or reopened.
--
-- Tenant convention: org_id, row-level security enabled and forced, the org_isolation, platform_roles and backup_read
-- policies, indexes starting with org_id. Expand only: a new table and new columns, one with a constant default (no
-- rewrite); the foreign key is added `not valid` and validated afterwards. The indexes of the existing tables are in
-- 0237_deputies_indexes.sql, built concurrently.
create table person_deputies (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  deputy_user_id uuid not null references users(id) on delete cascade,
  starts_on date not null,
  ends_on date not null,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  project_ids uuid[] check (cardinality(project_ids) between 1 and 50),
  set_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (user_id <> deputy_user_id),
  check (starts_on <= ends_on and starts_at < ends_at)
);
create index person_deputies_person_idx on person_deputies (org_id, user_id, ends_at);
create index person_deputies_deputy_idx on person_deputies (org_id, deputy_user_id, ends_at);
create index person_deputies_user_idx on person_deputies (user_id);
create index person_deputies_deputy_user_idx on person_deputies (deputy_user_id);
create index person_deputies_set_by_idx on person_deputies (set_by) where set_by is not null;
alter table person_deputies enable row level security;
alter table person_deputies force row level security;
create policy org_isolation on person_deputies
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on person_deputies as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on person_deputies as permissive for select to nexgile_backup using (true);

alter table spec_phase_approvals add column for_user_id uuid;
alter table spec_phase_approvals add column as_deputy boolean not null default false;
alter table spec_phase_approvals add constraint spec_phase_approvals_for_user_fk foreign key (for_user_id) references users(id) on delete set null not valid;
alter table spec_phase_approvals validate constraint spec_phase_approvals_for_user_fk;
alter table spec_phase_approvals add constraint spec_phase_approvals_deputy_check check (for_user_id is null or (as_deputy and (user_id is null or user_id <> for_user_id))) not valid;
alter table spec_phase_approvals validate constraint spec_phase_approvals_deputy_check;

alter table spec_phase_reopens add column for_user_id uuid;
alter table spec_phase_reopens add constraint spec_phase_reopens_for_user_fk foreign key (for_user_id) references users(id) on delete set null not valid;
alter table spec_phase_reopens validate constraint spec_phase_reopens_for_user_fk;

-- as in 0211_guests.sql, and the person an approval was given for
create or replace function guest_people() returns table (user_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with docs as materialized (select document_id, spec_id, kind from public.guest_documents()),
    stay as materialized (select org_id, user_id, guest_id from public.guest_stay())
  select s.user_id from stay s
  union select g.invited_by from stay s join public.org_guests g on g.id = s.guest_id
  union select gr.created_by from stay s join public.org_guest_grants gr on gr.org_id = s.org_id and gr.guest_id = s.guest_id
  union select x.person from docs d join public.spec_comment_threads t on t.document_id = d.document_id
    cross join lateral (values (t.created_by), (t.resolved_by), (t.rated_by)) x (person)
  union select c.author_user_id from docs d join public.spec_comment_threads t on t.document_id = d.document_id join public.spec_comments c on c.thread_id = t.id
  union select x.person from docs d join public.spec_phase_approvals a on a.spec_id = d.spec_id and a.phase = d.kind
    cross join lateral (values (a.user_id), (a.for_user_id)) x (person)
$$;
