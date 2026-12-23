-- SGN-10 (#1084): guests with a role on a whole project, and access that ends by itself (apps/platform-api/src/specs/guests/,
-- docs/adr/0028-guests-of-a-project.md, docs/specs/guests.md).
--
-- org_guest_grants: an access that names neither a spec nor a document is one to the whole project, as Viewer, Commenter or
--   Editor. `ending_told`: how many days before its end the person who gave it was last asked (14, then 1).
--   `confirmed_at`: when an Owner of the project last said that it is still right, at first when it was given; `review_asked_at`:
--   since when they are asked again; `paused_at`: nobody answered in time, so it gives nothing until somebody does.
-- org_guest_settings: `review_months` (0: never asked), whether guests may ask the agent, and how many answers each of
--   them gets a month.
-- memberships: `ends_at`, the same end for a member, who set it, and `ending_told`.
--
-- What a guest of a project sees is decided by the same two locks as a role on a part of one (the migrations project_areas and project_area_policies): routes that opt in, and
-- the policies. `area_projects()` answers for them every project but theirs, so `area_limit` closes those; `guest_limit`, new here,
-- closes the tables of the organisation: its members, its settings, its connections.
--
-- Expand only: new nullable columns, wider checks, new functions and policies.

alter table org_guest_grants add column ending_told smallint check (ending_told in (14, 1));
alter table org_guest_grants add column confirmed_at timestamptz;
alter table org_guest_grants add column confirmed_by uuid references users(id) on delete set null;
alter table org_guest_grants add column review_asked_at timestamptz;
alter table org_guest_grants add column paused_at timestamptz;
create index org_guest_grants_confirmed_by_idx on org_guest_grants (confirmed_by) where confirmed_by is not null;
create unique index org_guest_grants_whole_key on org_guest_grants (org_id, guest_id, project_id) where ended_at is null and guest_id is not null and spec_id is null and document_id is null;

alter table org_guest_grants drop constraint org_guest_grants_target_check;
alter table org_guest_grants add constraint org_guest_grants_target_check check (spec_id is null or document_id is null) not valid;
alter table org_guest_grants validate constraint org_guest_grants_target_check;
alter table org_guest_grants drop constraint org_guest_grants_role_check;
alter table org_guest_grants add constraint org_guest_grants_role_check
  check (case when spec_id is null and document_id is null then role in ('viewer', 'commenter', 'editor') else role in ('viewer', 'commenter', 'approver') end) not valid;
alter table org_guest_grants validate constraint org_guest_grants_role_check;

alter table org_guest_settings add column review_months smallint not null default 3 check (review_months between 0 and 12);
alter table org_guest_settings add column ai_enabled boolean not null default false;
alter table org_guest_settings add column ai_answers integer not null default 100 check (ai_answers between 1 and 10000);

alter table memberships add column ends_at timestamptz;
alter table memberships add column ends_set_by uuid references users(id) on delete set null;
alter table memberships add column ending_told smallint check (ending_told in (14, 1));

-- ── what a guest sees ───────────────────────────────────────────────────────

-- RPL-9: the project of a system that was switched off is only read (`parity_closings`).
create function project_read_only(p_org uuid, p_project uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.parity_closings c where c.org_id = p_org and c.read_only_project_id = p_project and c.closed_at is not null)
$$;

-- The projects a guest has a role on now. Not for the service to call: it answers for any organisation.
create function guest_projects_of(p_org uuid, p_user uuid) returns table (org_id uuid, project_id uuid, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select gr.org_id, gr.project_id, case when public.project_read_only(gr.org_id, gr.project_id) then 'viewer' else gr.role end, g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
    and gr.spec_id is null and gr.document_id is null
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null and p.kind = 'project'
$$;

-- Those a transaction may ask about (`guest_stay` of 0211).
create function guest_projects(p_user uuid default null) returns table (project_id uuid, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select p.project_id, p.role, p.guest_id, p.email_domain, p.ends_at
  from (select g.org_id, g.user_id from public.guest_stay(p_user) g) s cross join lateral public.guest_projects_of(s.org_id, s.user_id) p
$$;

-- The projects the signed-in person has a role on as a guest, in every organisation (`Db.withUser`).
create function guest_role_projects() returns table (org_id uuid, project_id uuid, key text, name text, role text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select g.org_id, g.project_id, p.key, p.name, g.role, g.ends_at
  from public.guest_projects_of(null, nullif(current_setting('app.user_id', true), '')::uuid) g join public.spec_projects p on p.id = g.project_id
$$;

-- Whether a document is in one of those projects.
create function guest_role_document(p_org uuid, p_document text) returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.spec_documents d
    join public.guest_projects_of(p_org, nullif(current_setting('app.user_id', true), '')::uuid) g on g.project_id = d.project_id
    where d.org_id = p_org and d.id::text = p_document and d.deleted_at is null)
$$;

-- The people with a role on a project as guests, for its members: whom something can be given to or asked.
create function guests_of_project(p_project uuid) returns table (user_id uuid, role text, email_domain text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select s.user_id, case when public.project_read_only(gr.org_id, gr.project_id) then 'viewer' else gr.role end, s.email_domain
  from public.org_guest_grants gr
  join public.org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
  join public.guest_stays_of(gr.org_id, g.user_id) s on s.guest_id = g.id
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
  where gr.org_id = public.limited_list_org() and gr.project_id = p_project and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
    and gr.spec_id is null and gr.document_id is null
$$;

-- As in the migration project_areas, without what is paused.
create or replace function guest_documents_of(p_org uuid, p_user uuid)
  returns table (org_id uuid, document_id uuid, project_id uuid, spec_id uuid, kind text, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct on (d.id) d.org_id, d.id, d.project_id, d.spec_id, d.kind, case when public.project_read_only(gr.org_id, gr.project_id) then 'viewer' else gr.role end, g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.paused_at is null and gr.ends_at > now()
  join public.spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
  -- index reads for each grant, not one join with `or`: that one reads every document of the project for every grant
  cross join lateral (
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.id = gr.document_id
    union all
    select x.* from public.spec_documents x where x.org_id = gr.org_id and x.spec_id = gr.spec_id
    union all
    select x.* from public.area_tree(gr.org_id, array[gr.document_id]) t join public.spec_documents x on x.org_id = gr.org_id and x.id = t.document_id where gr.with_area) d
  left join public.specs s on s.org_id = d.org_id and s.id = d.spec_id
  where d.project_id = gr.project_id and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
  order by d.id, case gr.role when 'approver' then 3 when 'commenter' then 2 else 1 end desc, gr.ends_at desc
$$;

-- ── the policies ────────────────────────────────────────────────────────────

-- Whether the person of the transaction is no guest of a project: true in a job, and for every member, also one who was a guest
-- before. One look at an index.
create function guest_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_user uuid := coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid;
begin
  if v_user is null then return true; end if;
  return not exists (
    select 1 from public.org_guests g
    join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.id and gr.ended_at is null and gr.spec_id is null and gr.document_id is null
    where g.org_id = nullif(current_setting('app.org_id', true), '')::uuid and g.user_id = v_user and g.ended_at is null
      and not exists (select 1 from public.memberships m where m.org_id = g.org_id and m.user_id = g.user_id));
end
$$;

create or replace function area_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_user uuid := coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid;
begin
  if v_user is null then return true; end if;
  return not exists (
    select 1 from public.spec_project_area_members a
    where a.org_id = nullif(current_setting('app.org_id', true), '')::uuid and a.user_id = v_user)
    and public.guest_open();
end
$$;

-- The projects of the guest of the transaction.
create function guest_own_projects() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 5 as $$
  select g.project_id from public.guest_projects_of(public.limited_list_org(), public.area_viewer()) g
$$;

-- For a guest of a project: every other project of the organisation.
create or replace function area_projects() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 20 as $$
  select a.project_id from public.area_projects_of(public.area_viewer()) a
  union all
  select p.id from public.spec_projects p
  where not public.guest_open() and p.org_id = public.limited_list_org() and p.id not in (select o.id from public.guest_own_projects() o (id))
$$;

-- With the documents that were given to a guest one by one, whose project they do not see.
create or replace function area_documents() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 20 as $$
  select a.document_id from public.area_documents_of(public.area_viewer()) a
  union
  select s.document_id from public.spec_document_shares s
  join public.area_projects_of(public.area_viewer()) a on a.project_id = s.project_id
  where s.org_id = public.limited_list_org() and s.user_id = public.area_viewer()
  union
  select g.document_id from public.guest_documents_of(public.limited_list_org(), public.area_viewer()) g
$$;

-- What the organisation lets its guests ask the agent: how many answers a month each (0: none), and how many of them `p_user` asked
-- for since `p_since`, in chats they deleted too. No row for somebody who is no guest. A guest reads none of the settings themselves.
create function guest_agent_use(p_user uuid, p_since timestamptz) returns table (allowed integer, used integer)
language sql stable security definer set search_path = pg_catalog, public as $$
  select case when coalesce(s.ai_enabled, false) then coalesce(s.ai_answers, 100) else 0 end,
    (select count(*)::int from public.spec_agent_chats c join public.spec_agent_chat_messages m on m.org_id = c.org_id and m.chat_id = c.id
      where c.org_id = g.org_id and c.user_id = p_user and m.role = 'agent' and m.created_at >= p_since)
  from public.guest_stay(p_user) g left join public.org_guest_settings s on s.org_id = g.org_id
$$;

-- The people a guest of a project sees the names of: those with a role on it, its guests, whoever did something there, and
-- those who let them in.
create function guest_project_people() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 50 as $$
  with own as materialized (select o.id from public.guest_own_projects() o (id)), org as materialized (select public.limited_list_org() as id)
  select public.area_viewer()
  union select m.user_id from own o join public.spec_project_members m on m.org_id = (select id from org) and m.project_id = o.id
  union select a.user_id from own o join public.spec_project_area_members a on a.org_id = (select id from org) and a.project_id = o.id
  union select g.user_id from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id join public.org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id
  union select gr.created_by from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id and gr.created_by is not null
  union select m.user_id from public.memberships m
    where m.org_id = (select id from org) and exists (select 1 from own o join public.spec_activity a on a.org_id = (select id from org) and a.project_id = o.id and a.actor_user_id = m.user_id)
$$;

do $$
declare f text;
begin
  foreach f in array array['guest_projects(uuid)', 'guest_role_projects()', 'guest_role_document(uuid, text)', 'guests_of_project(uuid)', 'guest_open()', 'guest_own_projects()', 'guest_agent_use(uuid, timestamptz)', 'guest_project_people()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
  revoke all on function guest_projects_of(uuid, uuid) from public;
  revoke all on function project_read_only(uuid, uuid) from public;
end $$;
