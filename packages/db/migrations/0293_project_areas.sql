-- SGN-7 (#1081): a role for a part of a project only (apps/platform-api/src/specs/areas/, docs/adr/0027-project-areas.md).
--
-- spec_project_area_members: somebody who has a role (`viewer`, `commenter`, `editor`) on parts of a private project and none on
--   the whole. spec_project_area_features: the parts, each a feature of the feature tree with everything under it.
--
-- What belongs to a part: the features of it, the specs that change one of them (`spec_feature_links`) with their documents, the
-- work items of those specs, the test cases that cover one of those specs or items, the knowledge files linked to one of those
-- documents or items, and what hangs on any of these. Everything else of the project belongs to nobody who sees a part only.
--
-- One rule in the database says what a person sees: `area_projects_of`, `area_documents_of` and the functions beside them. The
-- authorizer, the policies and the list "What can this person see?" ask it.
--
-- The next migration (project_area_policies) has the policies that ask the functions below, on every table that holds something of a project.
--
-- Expand only: new tables and functions.

create table spec_project_area_members (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null,
  role text not null check (role in ('viewer', 'commenter', 'editor')),
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (project_id, user_id),
  unique (org_id, project_id, user_id),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, user_id) references memberships (org_id, user_id) on delete cascade
);
create index spec_project_area_members_person_idx on spec_project_area_members (org_id, user_id);
create index spec_project_area_members_added_by_idx on spec_project_area_members (added_by) where added_by is not null;

create table spec_project_area_features (
  org_id uuid not null,
  project_id uuid not null,
  user_id uuid not null,
  document_id uuid not null,
  primary key (project_id, user_id, document_id),
  foreign key (org_id, project_id, user_id) references spec_project_area_members (org_id, project_id, user_id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade
);
create index spec_project_area_features_person_idx on spec_project_area_features (org_id, user_id);
create index spec_project_area_features_document_idx on spec_project_area_features (org_id, document_id);

do $$
declare t text;
begin
  foreach t in array array['spec_project_area_members', 'spec_project_area_features'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('create policy org_isolation on %I using (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid) with check (org_id = nullif(current_setting(''app.org_id'', true), '''')::uuid)', t);
    execute format('create policy platform_roles on %I as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true)', t);
    execute format('create policy backup_read on %I as permissive for select to nexgile_backup using (true)', t);
  end loop;
end $$;

-- A guest (0211) can be given a part of a project as well: a feature with all that is under it, and what belongs to those.
-- They read and comment on its documents, as on each document given to them; a guest has no lists, so nothing else changes.
alter table org_guest_grants add column with_area boolean not null default false;
alter table org_guest_grants add constraint org_guest_grants_area_check check (not with_area or (document_id is not null and role in ('viewer', 'commenter'))) not valid;
alter table org_guest_grants validate constraint org_guest_grants_area_check;

-- ── what a person sees ──────────────────────────────────────────────────────
--
-- The functions run as the owner of the tables, so they see every row, and answer for the organisation of the transaction
-- (`limited_list_org` of 0257). Those with a person as argument are for the checks of the platform; the policies ask the ones
-- without, for the person of the transaction.

-- The person a transaction is for: `app.user_id`, or `app.reader_id` where only the parts are to count (`asReader` of packages/db:
-- a transaction that a request, an agent's turn or a tool opens on the way without naming its person). Null in a job, and for a
-- service token, which has the role of the organisation it was made with and none on a project.
create function area_viewer() returns uuid language sql stable parallel safe set search_path = pg_catalog, public as $$
  select case when nullif(current_setting('app.service_token', true), '') is null
    then coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid end
$$;

-- The projects `p_user` sees a part of only, with their role there: a member of the organisation without a role on the whole
-- project. An owner or admin of the organisation, whoever has a role on the project, and everybody where the whole organisation
-- may read it, see all of it, whatever parts they were given.
create function area_projects_of(p_user uuid) returns table (project_id uuid, role text)
language sql stable security definer set search_path = pg_catalog, public as $$
  select a.project_id, case when m.role = 'viewer' or exists (select 1 from public.parity_closings c where c.org_id = a.org_id and c.read_only_project_id = a.project_id and c.closed_at is not null) then 'viewer' else a.role end
  from public.spec_project_area_members a
  join public.memberships m on m.org_id = a.org_id and m.user_id = a.user_id and m.role in ('editor', 'viewer')
  join public.spec_projects p on p.org_id = a.org_id and p.id = a.project_id and p.visibility = 'private'
  where a.org_id = public.limited_list_org() and a.user_id = p_user
    and not exists (select 1 from public.spec_project_members w where w.org_id = a.org_id and w.project_id = a.project_id and w.user_id = a.user_id)
$$;

-- The live documents of the parts that `p_features` are: each feature with all that is under it, and the documents of every
-- spec that changes one of those. Not for the service to call: it answers for any organisation.
create function area_tree(p_org uuid, p_features uuid[]) returns table (document_id uuid, project_id uuid, spec_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive parts as (
    select d.id, d.org_id, d.project_id
    from public.spec_documents d where d.org_id = p_org and d.id = any (p_features) and d.kind = 'feature' and d.deleted_at is null
    union
    select c.id, c.org_id, c.project_id
    from parts t join public.spec_documents c on c.org_id = t.org_id and c.parent_id = t.id and c.project_id = t.project_id and c.kind = 'feature' and c.deleted_at is null
  ), changed as (
    select distinct s.id, s.org_id, s.project_id
    from parts t
    join public.spec_feature_links l on l.org_id = t.org_id and l.document_id = t.id
    join public.specs s on s.org_id = l.org_id and s.id = l.spec_id and s.project_id = t.project_id and s.deleted_at is null
  )
  select t.id, t.project_id, null::uuid from parts t
  union all
  select d.id, d.project_id, d.spec_id from changed s join public.spec_documents d on d.org_id = s.org_id and d.spec_id = s.id and d.deleted_at is null
$$;

-- The live documents of the parts of `p_user`.
create function area_documents_of(p_user uuid) returns table (document_id uuid, project_id uuid, spec_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select t.document_id, t.project_id, t.spec_id
  from public.area_tree(public.limited_list_org(), (
    select array_agg(f.document_id) from public.area_projects_of(p_user) a
    join public.spec_project_area_features f on f.org_id = public.limited_list_org() and f.project_id = a.project_id and f.user_id = p_user)) t
$$;

-- Who sees each of `p_documents` because of a part only, a member or a guest: a feature is in every part above it.
create function area_readers_of(p_documents uuid[]) returns table (document_id uuid, area_id uuid, user_id uuid, guest_domain text)
language sql stable security definer set search_path = pg_catalog, public as $$
  with recursive up as (
    select d.id as asked, d.id, d.parent_id, d.org_id, d.project_id from public.spec_documents d
    where d.org_id = public.limited_list_org() and d.id = any (p_documents) and d.kind = 'feature' and d.deleted_at is null
    union
    select u.asked, d.id, d.parent_id, d.org_id, d.project_id
    from up u join public.spec_documents d on d.org_id = u.org_id and d.id = u.parent_id and d.project_id = u.project_id and d.kind = 'feature' and d.deleted_at is null
  )
  select u.asked, u.id, f.user_id, null::text from up u
  join public.spec_project_area_features f on f.org_id = u.org_id and f.document_id = u.id
  join public.area_projects_of(f.user_id) a on a.project_id = u.project_id
  union
  select u.asked, u.id, s.user_id, s.email_domain from up u
  join public.org_guest_grants g on g.org_id = u.org_id and g.document_id = u.id and g.with_area and g.guest_id is not null and g.ended_at is null and g.ends_at > now()
  join public.org_guests o on o.org_id = g.org_id and o.id = g.guest_id
  join public.guest_stays_of(g.org_id, o.user_id) s on s.guest_id = g.guest_id
$$;

create function area_specs_of(p_user uuid) returns table (spec_id uuid, project_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct d.spec_id, d.project_id from public.area_documents_of(p_user) d where d.spec_id is not null
$$;

create function area_items_of(p_user uuid) returns table (item_id uuid, project_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select w.id, w.project_id from public.area_specs_of(p_user) s
  join public.work_items w on w.org_id = public.limited_list_org() and w.spec_id = s.spec_id and w.project_id = s.project_id
$$;

create function area_cases_of(p_user uuid) returns table (case_id uuid, project_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  select c.id, c.project_id from public.area_specs_of(p_user) s
  join public.test_case_criteria k on k.org_id = public.limited_list_org() and k.spec_id = s.spec_id
  join public.test_cases c on c.org_id = k.org_id and c.id = k.case_id and c.project_id = s.project_id
  union
  select c.id, c.project_id from public.area_items_of(p_user) i
  join public.test_case_work_items k on k.org_id = public.limited_list_org() and k.work_item_id = i.item_id
  join public.test_cases c on c.org_id = k.org_id and c.id = k.case_id and c.project_id = i.project_id
$$;

create function area_files_of(p_user uuid) returns table (file_id uuid, project_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with linked as (
    select f.id, f.project_id from public.area_documents_of(p_user) d
    join public.knowledge_links l on l.org_id = public.limited_list_org() and l.target_type = 'document' and l.target_id = d.document_id
    join public.knowledge_files f on f.org_id = l.org_id and f.id = l.file_id and f.project_id = d.project_id
    union
    select f.id, f.project_id from public.area_items_of(p_user) i
    join public.knowledge_links l on l.org_id = public.limited_list_org() and l.target_type = 'work_item' and l.target_id = i.item_id
    join public.knowledge_files f on f.org_id = l.org_id and f.id = l.file_id and f.project_id = i.project_id
  )
  select id, project_id from linked
  union
  select f.id, f.project_id from linked l join public.knowledge_files f on f.org_id = public.limited_list_org() and f.attached_to = l.id
$$;

-- For the policies: the person of the transaction.

-- Whether nobody asks for whom a part is all there is: true in a job, and for everybody without a part. One look at an index;
-- plpgsql keeps its plan for the connection, and `parallel safe` keeps the plans of the queries it stands in.
create function area_open() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public as $$
declare
  v_user uuid := coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid;
begin
  if v_user is null then return true; end if;
  return not exists (
    select 1 from public.spec_project_area_members a
    where a.org_id = nullif(current_setting('app.org_id', true), '')::uuid and a.user_id = v_user);
end
$$;
create function area_projects() returns setof uuid language sql stable set search_path = pg_catalog, public as $$
  select a.project_id from public.area_projects_of(public.area_viewer()) a
$$;
-- With the documents that were shared with the person beside their parts (`spec_document_shares`).
create function area_documents() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as $$
  select a.document_id from public.area_documents_of(public.area_viewer()) a
  union
  select s.document_id from public.spec_document_shares s
  join public.area_projects_of(public.area_viewer()) a on a.project_id = s.project_id
  where s.org_id = public.limited_list_org() and s.user_id = public.area_viewer()
$$;
create function area_specs() returns setof uuid language sql stable set search_path = pg_catalog, public as $$
  select a.spec_id from public.area_specs_of(public.area_viewer()) a
$$;
create function area_items() returns setof uuid language sql stable set search_path = pg_catalog, public as $$
  select a.item_id from public.area_items_of(public.area_viewer()) a
$$;
create function area_cases() returns setof uuid language sql stable set search_path = pg_catalog, public as $$
  select a.case_id from public.area_cases_of(public.area_viewer()) a
$$;
create function area_files() returns setof uuid language sql stable set search_path = pg_catalog, public as $$
  select a.file_id from public.area_files_of(public.area_viewer()) a
$$;
-- The labels and phases that work items of the parts use: the others may name what is outside.
create function area_labels() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as $$
  select l.label_id from public.area_items_of(public.area_viewer()) i
  join public.work_item_label_links l on l.org_id = public.limited_list_org() and l.item_id = i.item_id
  union
  select l.label_id from public.area_cases_of(public.area_viewer()) c
  join public.test_case_labels l on l.org_id = public.limited_list_org() and l.case_id = c.case_id
$$;
create function area_phases() returns setof uuid language sql stable security definer set search_path = pg_catalog, public as $$
  select w.phase_id from public.area_items_of(public.area_viewer()) i
  join public.work_items w on w.org_id = public.limited_list_org() and w.id = i.item_id and w.phase_id is not null
$$;

-- ── searches ────────────────────────────────────────────────────────────────
-- The functions that search run as the owner of the tables, so the policies of the next migration do not reach into them, and each asks for
-- itself. The searches of knowledge files (0257 and later) leave out what `hidden_knowledge_files()` names: beside the files of
-- lists for named people, the files of a project that are in none of the parts the person sees of it.
create function area_hidden_files_of(p_user uuid) returns uuid[]
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce(array_agg(f.id), '{}') from public.area_projects_of(p_user) a
  join public.knowledge_files f on f.org_id = public.limited_list_org() and f.project_id = a.project_id
  where f.id not in (select s.file_id from public.area_files_of(p_user) s)
$$;
create or replace function hidden_knowledge_files() returns uuid[] language sql stable set search_path = pg_catalog, public as $$
  select public.hidden_knowledge_files_of(public.limited_list_viewer()) || public.area_hidden_files_of(public.area_viewer())
$$;

-- As in 0160, with the parts.
create or replace function spec_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_whole boolean,
  p_projects uuid[],
  p_types text[],
  p_spec_ids uuid[],
  p_kinds text[],
  p_statuses text[],
  p_assignee uuid,
  p_resolved boolean,
  p_key text,
  p_slug_specs uuid[],
  p_limit integer,
  p_offset integer
) returns table (
  id bigint,
  object_type text,
  object_id uuid,
  project_id uuid,
  document_id uuid,
  spec_id uuid,
  heading_path text,
  anchor jsonb,
  snippet text,
  whole boolean,
  updated_at timestamptz
)
language sql stable security definer set search_path = pg_catalog, public as $$
  with org as materialized (
    select nullif(current_setting('app.org_id', true), '')::uuid as id
  ),
  -- SGN-7: what somebody who sees parts of projects has in them; nobody else's search asks for more than the first
  part as materialized (
    select public.area_open() as is_open
  ),
  languages as materialized (
    select l.config, l.query, l.n from unnest(p_configs, p_queries) with ordinality as l(config, query, n)
  ),
  asked as materialized (
    select a.config, a.query,
      -- every word with weight A: a prefix (a question of one character) keeps its mark after the weight
      replace(regexp_replace(a.query::text, '(''(?:[^''\\]|''''|\\.)*'')', '\1:A', 'g'), ':A:*', ':*A')::tsquery as heading
    from (select 'tsv' as config, p_english as query union all select l.config, l.query from languages l) a
  ),
  matched as (
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, c.tsv as words, 'tsv' as config
    from public.spec_search_chunks c
    where c.tsv @@ p_english and (p_configs is null or c.search_words is null)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, c.search_words, l.config
    from languages l
    join public.spec_search_chunks c on c.search_words @@ l.query
    where l.config = any(c.search_configs)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
      and (cardinality(c.search_configs) = 1 or not exists (
        select 1 from languages b where b.n < l.n and b.config = any(c.search_configs) and c.search_words @@ b.query))
    union all
    -- a spec's slug, and an item's key, typed alone: found whatever the words
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_slug_specs is not null and c.org_id = (select org.id from org) and c.spec_id = any(p_slug_specs)
      and c.object_type = 'document' and c.chunk_index = 0 and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, coalesce(c.search_words, c.tsv), 'tsv'
    from public.spec_search_chunks c
    where p_key is not null and c.org_id = (select org.id from org) and c.object_type = 'test_case'
      and c.anchor ->> 'key' = p_key and c.project_id = any(p_projects)
      and not coalesce(c.tsv @@ p_english and (p_configs is null or c.search_words is null), false)
      and not exists (select 1 from languages l where l.config = any(c.search_configs) and c.search_words @@ l.query)
  ),
  hits as (
    select m.id, m.config,
      coalesce(p_key is not null and m.object_type in ('work_item', 'test_case') and m.anchor ->> 'key' = p_key, false) as key_hit,
      coalesce(m.spec_id = any(p_slug_specs), false) as slug_hit,
      coalesce(m.words @@ a.heading
        or (m.object_type in ('work_item', 'test_case')
          and to_tsvector((case m.config when 'tsv' then 'english' else m.config end)::regconfig, split_part(m.text, E'\n', 1)) @@ a.query), false) as title_hit,
      coalesce(ts_rank_cd(m.words, a.query), 0) as score
    from matched m
    join asked a on a.config = m.config
    where (p_types is null or m.object_type = any(p_types))
      and ((select part.is_open from part) or m.project_id <> all ((select array(select public.area_projects()))::uuid[])
        or m.document_id in (select public.area_documents())
        or (m.object_type = 'work_item' and m.object_id in (select public.area_items()))
        or (m.object_type = 'test_case' and m.object_id in (select public.area_cases())))
      and (p_spec_ids is null or m.spec_id = any(p_spec_ids))
      and (p_resolved is null or (m.object_type = 'comment' and (m.anchor ->> 'resolved')::boolean = p_resolved))
      and (p_kinds is null or exists (
        select 1 from public.spec_documents d
        where d.org_id = (select org.id from org) and d.id = m.document_id and d.kind = any(p_kinds)))
      and ((p_statuses is null and p_assignee is null) or (m.object_type = 'work_item' and exists (
        select 1 from public.work_items w
        where w.org_id = (select org.id from org) and w.id = m.object_id
          and (p_statuses is null or w.status = any(p_statuses))
          and (p_assignee is null or w.assignee_user_id = p_assignee))))
  ),
  page as (
    select * from hits
    order by key_hit desc, slug_hit desc, title_hit desc, score desc, id
    limit p_limit offset p_offset
  )
  select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.heading_path, c.anchor,
    case when s.whole then c.text else
      ts_headline((case p.config when 'tsv' then 'english' else p.config end)::regconfig, c.text, coalesce(a.query, ''::tsquery),
        'MaxFragments=2, MaxWords=24, MinWords=8, ShortWord=2, FragmentDelimiter=" … ", StartSel="' || chr(57344)
          || '", StopSel="' || chr(57345) || '"') end as snippet,
    s.whole,
    c.updated_at
  from page p
  join asked a on a.config = p.config
  join public.spec_search_chunks c on c.id = p.id and c.org_id = (select org.id from org)
  cross join lateral (select p_whole or coalesce('simple' = any(c.search_configs), false) as whole) s
  order by p.key_hit desc, p.slug_hit desc, p.title_hit desc, p.score desc, p.id
$$;

-- ── guests ──────────────────────────────────────────────────────────────────
-- As in the migration parity_closings, with the third read.
create or replace function guest_documents_of(p_org uuid, p_user uuid)
  returns table (org_id uuid, document_id uuid, project_id uuid, spec_id uuid, kind text, role text, guest_id uuid, email_domain text, ends_at timestamptz)
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct on (d.id) d.org_id, d.id, d.project_id, d.spec_id, d.kind,
    case when exists (select 1 from public.parity_closings c where c.org_id = gr.org_id and c.read_only_project_id = gr.project_id and c.closed_at is not null) then 'viewer' else gr.role end,
    g.guest_id, g.email_domain, gr.ends_at
  from public.guest_stays_of(p_org, p_user) g
  join public.org_guest_grants gr on gr.org_id = g.org_id and gr.guest_id = g.guest_id and gr.ended_at is null and gr.ends_at > now()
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

do $$
declare f text;
begin
  foreach f in array array['area_viewer()', 'area_hidden_files_of(uuid)', 'area_readers_of(uuid[])', 'area_projects_of(uuid)', 'area_documents_of(uuid)', 'area_specs_of(uuid)', 'area_items_of(uuid)', 'area_cases_of(uuid)', 'area_files_of(uuid)',
    'area_open()', 'area_projects()', 'area_documents()', 'area_specs()', 'area_items()', 'area_cases()', 'area_files()', 'area_labels()', 'area_phases()'] loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to nexgile_app', f);
  end loop;
  revoke all on function area_tree(uuid, uuid[]) from public;
  -- Nearly every statement asks for nobody's part, so the planner is not to count on the reads: with PostgreSQL's own guess of
  -- 1,000 rows each, a list with a policy in a condition of its own looked much more expensive than it is.
  alter function area_open() cost 1;
  foreach f in array array['area_projects()', 'area_documents()', 'area_specs()', 'area_items()', 'area_cases()', 'area_files()', 'area_labels()', 'area_phases()'] loop
    execute format('alter function %s cost 1 rows 20', f);
  end loop;
end $$;
