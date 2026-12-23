-- SCP-2 (#1049): what a contract says and what is delivered, what stands outside it, and lists for named people
-- (apps/platform-api/src/specs/demands/, docs/specs/demands.md).
--
-- demands.deliverable, acceptance, has_penalty, due_on: what a clause of a contract names besides its words: what is handed
--   over, how it is accepted, whether a penalty stands on it, and the day the source gives. They wait and are accepted with
--   the demand; the day becomes the answer's `due_on` then.
-- demand_answers.accepted_*: somebody says that the customer accepted what the clause asks for, on which day and by what proof.
-- contract_scope_marks: why a spec, a feature or a work item that no clause asks for is done nevertheless.
--
-- demand_lists.is_limited with demand_list_members: only these people read the list, whatever their role. Its files
--   (`file_ids`: those of every version of its source) are read by the same people alone. So lists that are read from one
--   file are limited or open together (`demand_lists_beside`, `limit_demand_lists`, asked by demands/people.ts), and one that
--   were not is hidden with the file all the same. Row-level security keeps to it, so that no query has to remember it:
--
--   - `limited_people` on demand_lists and on knowledge_files is a restrictive policy: it takes rows away from what
--     org_isolation shows. It asks `hidden_demand_lists()` and `hidden_knowledge_files()` once for each statement.
--   - They answer for the person of the transaction (`app.user_id`). A transaction without one is a job of the platform
--     (reading a file, following the text of a requirement): it sees every row, and what it tells a person is checked for
--     that person (`hidden_…_of`, apps/platform-api/src/knowledge/authz.ts). A service token (`app.service_token`) is nobody
--     by name, so it reads no limited list, whoever made it.
--   - The other tables of a list and of a file hold no policy of their own: what reads them for a person joins one of the
--     two. `demand_list_heads` answers the names and kinds of all lists of a project, for who may only know that there is one.
--   - The two searches of knowledge files run as their owner (0249), so they ask the function themselves.
--
-- Expand only: new tables and columns with constant defaults (no rewrite); checks and foreign keys are added `not valid` and
-- validated afterwards.
alter table demands
  add column deliverable text,
  add column acceptance text,
  add column has_penalty boolean,
  add column due_on date;
alter table demands
  add constraint demands_deliverable_check check (length(deliverable) between 1 and 500) not valid,
  add constraint demands_acceptance_check check (length(acceptance) between 1 and 1000) not valid;
alter table demands validate constraint demands_deliverable_check;
alter table demands validate constraint demands_acceptance_check;

alter table demand_answers
  add column accepted_on date,
  add column accepted_proof text,
  add column accepted_by uuid,
  add column accepted_at timestamptz;
alter table demand_answers
  add constraint demand_answers_accepted_check check (num_nonnulls(accepted_on, accepted_proof, accepted_at) in (0, 3) and (accepted_by is null or accepted_on is not null)) not valid,
  add constraint demand_answers_proof_check check (length(accepted_proof) between 1 and 1000) not valid,
  add constraint demand_answers_accepted_by_fkey foreign key (accepted_by) references users(id) on delete set null not valid;
alter table demand_answers validate constraint demand_answers_accepted_check;
alter table demand_answers validate constraint demand_answers_proof_check;
alter table demand_answers validate constraint demand_answers_accepted_by_fkey;

alter table demand_lists add column is_limited boolean not null default false;
alter table demand_lists add column file_ids uuid[] not null default '{}';
update demand_lists l set file_ids = s.ids
from (select org_id, list_id, array_agg(distinct file_id) as ids from demand_sections where file_id is not null group by org_id, list_id) s
where s.org_id = l.org_id and s.list_id = l.id;

create table demand_list_members (
  org_id uuid not null references organizations(id) on delete cascade,
  list_id uuid not null,
  user_id uuid not null references users(id) on delete cascade,
  added_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (org_id, list_id, user_id),
  foreign key (org_id, list_id) references demand_lists (org_id, id) on delete cascade
);
create index demand_list_members_user_idx on demand_list_members (user_id);
create index demand_list_members_added_by_idx on demand_list_members (added_by) where added_by is not null;
alter table demand_list_members enable row level security;
alter table demand_list_members force row level security;
create policy org_isolation on demand_list_members
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on demand_list_members as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on demand_list_members as permissive for select to nexgile_backup using (true);

create table contract_scope_marks (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null,
  -- What is marked: one of the three. A feature is its document.
  spec_id uuid,
  document_id uuid,
  work_item_id uuid,
  mark text not null check (mark in ('goodwill', 'change_request', 'internal')),
  change_request_id uuid,
  marked_by uuid references users(id) on delete set null,
  marked_at timestamptz not null default now(),
  unique (org_id, id),
  check (num_nonnulls(spec_id, document_id, work_item_id) = 1),
  check (change_request_id is null or mark = 'change_request'),
  foreign key (org_id, project_id) references spec_projects (org_id, id) on delete cascade,
  foreign key (org_id, spec_id) references specs (org_id, id) on delete cascade,
  foreign key (org_id, document_id) references spec_documents (org_id, id) on delete cascade,
  foreign key (org_id, work_item_id) references work_items (org_id, id) on delete cascade,
  foreign key (org_id, change_request_id) references change_requests (org_id, id) on delete set null (change_request_id)
);
create unique index contract_scope_marks_spec_idx on contract_scope_marks (org_id, spec_id) where spec_id is not null;
create unique index contract_scope_marks_document_idx on contract_scope_marks (org_id, document_id) where document_id is not null;
create unique index contract_scope_marks_work_item_idx on contract_scope_marks (org_id, work_item_id) where work_item_id is not null;
create index contract_scope_marks_project_idx on contract_scope_marks (org_id, project_id);
create index contract_scope_marks_request_idx on contract_scope_marks (org_id, change_request_id) where change_request_id is not null;
create index contract_scope_marks_marked_by_idx on contract_scope_marks (marked_by) where marked_by is not null;
alter table contract_scope_marks enable row level security;
alter table contract_scope_marks force row level security;
create policy org_isolation on contract_scope_marks
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
create policy platform_roles on contract_scope_marks as permissive for all to nexgile_migrator, nexgile_system using (true) with check (true);
create policy backup_read on contract_scope_marks as permissive for select to nexgile_backup using (true);

-- ── who reads a limited list ────────────────────────────────────────────────

-- Whose eyes a transaction has: a person; nobody by name for a service token and for a guest (an id no account has); null for
-- a job.
create function limited_list_viewer() returns uuid language sql stable set search_path = pg_catalog, public as $$
  select case when current_setting('app.service_token', true) = 'on' or nullif(current_setting('app.guest_org_id', true), '') is not null then '00000000-0000-0000-0000-000000000000'::uuid
    else nullif(current_setting('app.user_id', true), '')::uuid end
$$;
create function limited_list_org() returns uuid language sql stable set search_path = pg_catalog, public as $$
  select coalesce(nullif(current_setting('app.org_id', true), ''), nullif(current_setting('app.guest_org_id', true), ''))::uuid
$$;

-- The files of limited lists that `p_user` may not open: those of no limited list the person is on. None without a person.
create function hidden_knowledge_files_of(p_user uuid) returns uuid[] language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce(array_agg(distinct f.id), '{}')
  from public.demand_lists l cross join lateral unnest(l.file_ids) f(id)
  where p_user is not null and l.org_id = public.limited_list_org() and l.is_limited
    and not exists (
      select 1 from public.demand_list_members m join public.demand_lists o on o.org_id = m.org_id and o.id = m.list_id and o.is_limited
      where m.org_id = l.org_id and m.user_id = p_user and f.id = any (o.file_ids))
$$;

-- The lists `p_user` may not open: limited ones the person is not on, and those read from a file they may not open.
create function hidden_demand_lists_of(p_user uuid) returns uuid[] language sql stable security definer set search_path = pg_catalog, public as $$
  with files as materialized (select public.hidden_knowledge_files_of(p_user) as ids)
  select coalesce(array_agg(l.id), '{}')
  from public.demand_lists l cross join files f
  where p_user is not null and l.org_id = public.limited_list_org()
    and (l.file_ids && f.ids
      or (l.is_limited and not exists (select 1 from public.demand_list_members m where m.org_id = l.org_id and m.list_id = l.id and m.user_id = p_user)))
$$;

create function hidden_knowledge_files() returns uuid[] language sql stable set search_path = pg_catalog, public as $$
  select public.hidden_knowledge_files_of(public.limited_list_viewer())
$$;
create function hidden_demand_lists() returns uuid[] language sql stable set search_path = pg_catalog, public as $$
  select public.hidden_demand_lists_of(public.limited_list_viewer())
$$;

-- What everyone who reads a project may know of its lists: that there is one, of which kind, and whether they may open it.
-- Its name is for who manages the project.
create function demand_list_heads(p_project uuid) returns table (id uuid, name text, kind text, revision integer, is_limited boolean, is_hidden boolean)
language sql stable security definer set search_path = pg_catalog, public as $$
  select l.id, l.name, l.kind, l.revision, l.is_limited, l.id = any (h.ids)
  from public.demand_lists l cross join (select public.hidden_demand_lists() as ids) h
  where l.org_id = nullif(current_setting('app.org_id', true), '')::uuid and l.project_id = p_project
$$;

-- The lists that are read from one of these files, from another file of such a list, and so on. It holds the organisation's
-- lists until the end of the transaction, so that two people do not limit and make one of them at the same time.
create function demand_lists_beside(p_files uuid[]) returns table (id uuid, project_id uuid, is_limited boolean, is_hidden boolean, file_ids uuid[])
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
#variable_conflict use_column
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_files uuid[] := p_files;
  v_lists uuid[] := '{}';
  v_more uuid[];
begin
  perform pg_advisory_xact_lock(hashtextextended('demand_lists ' || v_org::text, 0));
  loop
    select array_agg(l.id) into v_more from public.demand_lists l where l.org_id = v_org and l.file_ids && v_files and l.id <> all (v_lists);
    exit when v_more is null;
    v_lists := v_lists || v_more;
    select array_agg(distinct f.id) into v_files from public.demand_lists l cross join lateral unnest(l.file_ids) f(id) where l.org_id = v_org and l.id = any (v_lists);
  end loop;
  return query
    select l.id, l.project_id, l.is_limited, l.id = any (public.hidden_demand_lists()), l.file_ids from public.demand_lists l where l.org_id = v_org and l.id = any (v_lists);
end
$$;

-- Limits lists to these people, or opens them (`p_people` null). As the owner of the tables: whoever changes the people of a
-- list may not be one of them. Who may do it, and to which lists together, is checked before (demands/people.ts).
create function limit_demand_lists(p_lists uuid[], p_people uuid[], p_by uuid, p_at timestamptz) returns void
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
begin
  update public.demand_lists l set is_limited = p_people is not null, revision = l.revision + 1, updated_by = p_by, updated_at = p_at
  where l.org_id = v_org and l.id = any (p_lists);
  delete from public.demand_list_members m where m.org_id = v_org and m.list_id = any (p_lists) and (p_people is null or m.user_id <> all (p_people));
  insert into public.demand_list_members (org_id, list_id, user_id, added_by, created_at)
  select v_org, l.id, p.id, p_by, p_at from public.demand_lists l cross join unnest(p_people) p(id) where l.org_id = v_org and l.id = any (p_lists)
  on conflict do nothing;
end
$$;

revoke all on function limited_list_viewer() from public;
revoke all on function limited_list_org() from public;
revoke all on function demand_lists_beside(uuid[]) from public;
revoke all on function limit_demand_lists(uuid[], uuid[], uuid, timestamptz) from public;
revoke all on function hidden_knowledge_files_of(uuid) from public;
revoke all on function hidden_demand_lists_of(uuid) from public;
revoke all on function hidden_knowledge_files() from public;
revoke all on function hidden_demand_lists() from public;
revoke all on function demand_list_heads(uuid) from public;
grant execute on function limited_list_viewer() to nexgile_app;
grant execute on function limited_list_org() to nexgile_app;
grant execute on function demand_lists_beside(uuid[]) to nexgile_app;
grant execute on function limit_demand_lists(uuid[], uuid[], uuid, timestamptz) to nexgile_app;
grant execute on function hidden_knowledge_files_of(uuid) to nexgile_app;
grant execute on function hidden_demand_lists_of(uuid) to nexgile_app;
grant execute on function hidden_knowledge_files() to nexgile_app;
grant execute on function hidden_demand_lists() to nexgile_app;
grant execute on function demand_list_heads(uuid) to nexgile_app;

create policy limited_people on demand_lists as restrictive for select to nexgile_app
  using (id <> all ((select public.hidden_demand_lists())::uuid[]));
create policy limited_people on knowledge_files as restrictive for select to nexgile_app
  using (id <> all ((select public.hidden_knowledge_files())::uuid[]) and (attached_to is null or attached_to <> all ((select public.hidden_knowledge_files())::uuid[])));

-- ── the two searches ────────────────────────────────────────────────────────

-- As in 0249, but for `h`: a file of a limited list is found by its people alone, and so is what is attached to it.
create or replace function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer,
  p_aside text[],
  p_standing text
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  with files as materialized (
    -- the files that decide what `p_standing` leaves out, or finds alone. A file is replaced while the one that counts can
    -- be found where it can (0209); one that is replaced and withdrawn is an older copy
    select array_agg(f.id) as ids
    from (
      select id, project_id, superseded_by, source_state from public.knowledge_files
      where org_id = nullif(current_setting('app.org_id', true), '')::uuid and superseded_by is not null
      union all
      select id, project_id, superseded_by, source_state from public.knowledge_files
      where org_id = nullif(current_setting('app.org_id', true), '')::uuid and superseded_by is null and source_state = 'withdrawn'
    ) f
    left join public.knowledge_files w on 'replaced' = any(p_aside) and w.id = f.superseded_by and w.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)
    where p_standing is not null and case p_standing
      when 'replaced' then w.id is not null
      when 'withdrawn' then w.id is null and f.source_state = 'withdrawn' and 'withdrawn' = any(p_aside)
      else w.id is not null or (f.source_state = 'withdrawn' and 'withdrawn' = any(p_aside)) end
  ),
  matched as (
    select m.id, m.file_id, m.ordinal, m.score, 0::bigint as n
    from files r
    cross join lateral public.knowledge_search_passages(null, p_english, p_configs is not null, p_org_files, p_project_id, p_prefer, p_standing <> 'counts', r.ids) m
    where p_english is not null
    union all
    select m.id, m.file_id, m.ordinal, m.score, l.n
    from files r
    cross join unnest(p_configs, p_queries) with ordinality as l(config, query, n)
    cross join lateral public.knowledge_search_passages(l.config, l.query, false, p_org_files, p_project_id, p_prefer, p_standing <> 'counts', r.ids) m
  ),
  -- each passage once; one of several languages is scored by the first of them that finds it
  once as (
    select distinct on (m.id) m.id, m.file_id, m.ordinal, m.score from matched m order by m.id, m.n
  ),
  ranked as (
    select o.*, row_number() over (partition by o.file_id order by o.score desc, o.ordinal) as n from once o
  ),
  -- the texts are read for the hits alone: a common word matches tens of thousands of passages
  page as (
    select r.*, f.name, f.project_id, coalesce(r.file_id = any(p_prefer), false) as preferred
    from ranked r
    join public.knowledge_files f on f.id = r.file_id and f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
    cross join (select public.hidden_knowledge_files() as ids) h
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
      and f.id <> all (h.ids) and (f.attached_to is null or f.attached_to <> all (h.ids))
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;

-- As in 0249, but for `v_open`.
create or replace function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_aside text[],
  p_standing text,
  p_exact integer default 10000
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, similarity real)
language plpgsql volatile security definer set search_path = pg_catalog, public as $$
declare
  v_org uuid := nullif(current_setting('app.org_id', true), '')::uuid;
  v_length integer := cardinality(p_question);
  v_type text := format('halfvec(%s)', cardinality(p_question));
  v_passages integer;
  -- as `knowledge_search_languages` has them: a file being deleted is found no more
  v_status constant text := $l$'ready', 'uploading', 'processing', 'held'$l$;
  -- as `knowledge_search_languages` has it: how the file stands
  v_standing constant text := $r$(case
    when 'replaced' = any($9) and f.superseded_by is not null and exists (
      select 1 from public.knowledge_files w
      where w.id = f.superseded_by and w.org_id = $2 and w.status in ('ready', 'uploading', 'processing', 'held') and (w.project_id is null or w.project_id = f.project_id)) then 'replaced'
    when 'withdrawn' = any($9) and f.source_state = 'withdrawn' then 'withdrawn' else 'counts' end)$r$;
  v_hidden uuid[] := public.hidden_knowledge_files();
  -- a file of a limited list is found by its people alone, and so is what is attached to it
  v_open constant text := $h$f.id <> all ($10) and (f.attached_to is null or f.attached_to <> all ($10))$h$;
  v_near text;
begin
  if v_org is null or v_length is null or to_regtype('halfvec') is null then
    return;
  end if;
  select count(*) into v_passages from (
    select 1 from public.knowledge_chunks c
    where c.org_id = v_org and ((p_org_files and c.project_id is null) or c.project_id = p_project_id)
    limit p_exact + 1
  ) s;
  if v_passages <= p_exact then
    -- `+ 0`: with the plain distance the planner may still take the index and stop before it has reached every passage
    v_near := format($q$
      select v.chunk_id, (v.embedding::%1$s <=> $1::%1$s) + 0 as distance
      from (
        select c.id from public.knowledge_chunks c join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
        where c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s) and %5$s
          and ($8 is null or $8 = %4$s)
        offset 0
      ) c
      join public.knowledge_chunk_vectors v on v.chunk_id = c.id and v.model = $5
      where v.org_id = $2 and cardinality(v.embedding) = %2$s
      order by 2 limit $6
    $q$, v_type, v_length, v_status, v_standing, v_open);
  else
    if not exists (
      select 1 from pg_index i join pg_class k on k.oid = i.indexrelid
      where i.indrelid = 'public.knowledge_chunk_vectors'::regclass and k.relname = 'knowledge_chunk_vectors_near_' || v_length and i.indisvalid
    ) then
      return;
    end if;
    perform set_config('hnsw.iterative_scan', 'relaxed_order', true), set_config('hnsw.ef_search', '100', true), set_config('hnsw.max_scan_tuples', '40000', true);
    v_near := format($q$
      select v.chunk_id, v.embedding::%1$s <=> $1::%1$s as distance
      from public.knowledge_chunk_vectors v
      where v.org_id = $2 and v.model = $5 and cardinality(v.embedding) = %2$s
        and exists (
          select 1 from public.knowledge_chunks c join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
          where c.id = v.chunk_id and c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s) and %5$s
            and ($8 is null or $8 = %4$s)
        )
      order by v.embedding::%1$s <=> $1::%1$s limit $6
    $q$, v_type, v_length, v_status, v_standing, v_open);
  end if;
  return query execute format($q$
    with near as materialized (%s)
    select f.id, f.name, c.version, f.project_id, c.heading_path, c.text, (1 - n.distance)::real
    from near n
    join public.knowledge_chunks c on c.id = n.chunk_id and c.org_id = $2
    join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
    where 1 - n.distance >= $7
    order by n.distance, c.id
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside, v_hidden;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;

-- The ones before (0230, 0209), for the release that still asks them.
create or replace function knowledge_search_languages(
  p_english tsquery,
  p_configs text[],
  p_queries tsquery[],
  p_org_files boolean,
  p_project_id uuid,
  p_prefer uuid[],
  p_hits_per_file integer,
  p_limit integer,
  p_replaced boolean
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, score real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  select * from public.knowledge_search_languages(p_english, p_configs, p_queries, p_org_files, p_project_id, p_prefer, p_hits_per_file, p_limit, '{replaced}'::text[], case when p_replaced then 'replaced' when not p_replaced then 'counts' end)
$$;
create or replace function knowledge_search_meaning(
  p_model text,
  p_question real[],
  p_org_files boolean,
  p_project_id uuid,
  p_nearest integer,
  p_least real,
  p_replaced boolean,
  p_exact integer default 10000
) returns table (file_id uuid, name text, version integer, project_id uuid, heading_path text[], text text, similarity real)
language sql volatile security definer set search_path = pg_catalog, public as $$
  select * from public.knowledge_search_meaning(p_model, p_question, p_org_files, p_project_id, p_nearest, p_least, '{replaced}'::text[], case when p_replaced then 'replaced' when not p_replaced then 'counts' end, p_exact)
$$;
