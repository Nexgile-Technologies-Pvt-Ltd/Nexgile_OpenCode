-- Comments that no guest reads (docs/specs/comments.md#only-for-members, docs/adr/0025-guests.md).
--
-- spec_comment_threads.members_only: only members of the organisation read the thread. A guest reads every other thread of the
-- documents given to them, and a guest with a role on the project every other thread of the project.
--
-- `no_guest()` says whose transaction it is; the policies `members_only` leave the thread out for every guest, with its comments,
-- who read it, its files, what the search has of it and what the activity says of it, whichever way the guest came in and whether the
-- route reads or writes. For everybody else they cost one look at an index a statement. A guest of single documents reads through
-- `guest_read` (0211_guests.sql), which leaves the thread out too, and `guest_people()` no longer names who wrote only there.
--
-- Expand only: threads of the release before this one are for everybody who reads the document, as they were.

alter table spec_comment_threads add column members_only boolean not null default false;

-- Whether the person of the transaction is no guest of the organisation, of any kind: true in a job, and for every member.
create function no_guest() returns boolean
language plpgsql stable parallel safe security definer set search_path = pg_catalog, public cost 1 as $$
declare
  v_user uuid := coalesce(nullif(current_setting('app.user_id', true), ''), nullif(current_setting('app.reader_id', true), ''))::uuid;
begin
  if nullif(current_setting('app.guest_org_id', true), '') is not null then return false; end if;
  if v_user is null then return true; end if;
  return not exists (
    select 1 from public.org_guests g
    where g.org_id = nullif(current_setting('app.org_id', true), '')::uuid and g.user_id = v_user and g.ended_at is null
      and not exists (select 1 from public.memberships m where m.org_id = g.org_id and m.user_id = g.user_id));
end
$$;

-- How many comment threads of these documents are open, those only members read counted too: an approval waits for them whoever
-- gives it. The numbers only.
create function open_comment_threads(p_documents uuid[]) returns table (document_id uuid, threads integer, members_only integer)
language sql stable security definer set search_path = pg_catalog, public as $$
  select t.document_id, count(*)::integer, (count(*) filter (where t.members_only))::integer
  from public.spec_comment_threads t
  where t.org_id = public.limited_list_org() and t.document_id = any (p_documents) and t.status = 'open'
  group by t.document_id
$$;

-- Which of these documents a guest may open now, or somebody who was invited and has not come yet: by a grant on the document, on its
-- spec, on a feature with everything under it, or on the project.
create function guests_reach(p_documents uuid[]) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  with docs as materialized (
    select d.id, d.project_id, d.spec_id from public.spec_documents d where d.org_id = public.limited_list_org() and d.id = any (p_documents)
  ), given as materialized (
    select gr.project_id, gr.spec_id, gr.document_id, gr.with_area from public.org_guest_grants gr
    where gr.org_id = public.limited_list_org() and gr.project_id in (select d.project_id from docs d)
      and gr.ended_at is null and gr.ends_at > now() and gr.question_person_id is null
      and (exists (select 1 from public.org_guests g where g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null)
        or exists (select 1 from public.guest_invitations i
          where i.org_id = gr.org_id and i.id = gr.invitation_id and gr.guest_id is null and i.accepted_at is null and i.revoked_at is null))
  )
  select d.id from docs d
  where exists (select 1 from given g where g.project_id = d.project_id
    and (g.document_id = d.id or g.spec_id = d.spec_id or (g.document_id is null and g.spec_id is null)))
  union
  select t.document_id from public.area_tree(public.limited_list_org(), (select array_agg(g.document_id) from given g where g.with_area)) t
  where t.document_id = any (p_documents)
$$;

-- What a guest is given with each of these features and everything under it.
create function guest_area_documents(p_features uuid[]) returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select distinct t.document_id from public.area_tree(public.limited_list_org(), p_features) t
$$;

revoke execute on function no_guest(), open_comment_threads(uuid[]), guests_reach(uuid[]), guest_area_documents(uuid[]) from public;
grant execute on function no_guest(), open_comment_threads(uuid[]), guests_reach(uuid[]), guest_area_documents(uuid[]) to nexgile_app;

-- for every command: a guest does not make, change or empty such a thread either
create policy members_only on spec_comment_threads as restrictive for all to nexgile_app
  using (not members_only or (select public.no_guest())) with check (not members_only or (select public.no_guest()));
-- what hangs on a thread is shown with it: the policies of the threads decide in the subselect
create policy members_only on spec_comments as restrictive for select to nexgile_app
  using ((select public.no_guest()) or exists (select 1 from public.spec_comment_threads t where t.org_id = spec_comments.org_id and t.id = spec_comments.thread_id));
create policy members_only on spec_comment_reads as restrictive for select to nexgile_app
  using ((select public.no_guest()) or exists (select 1 from public.spec_comment_threads t where t.org_id = spec_comment_reads.org_id and t.id = spec_comment_reads.thread_id));
create policy members_only on spec_attachments as restrictive for select to nexgile_app
  using ((select public.no_guest()) or target_type <> 'comment' or exists (select 1 from public.spec_comments c where c.org_id = spec_attachments.org_id and c.id = spec_attachments.target_id));
create policy members_only on spec_search_chunks as restrictive for select to nexgile_app
  using ((select public.no_guest()) or object_type <> 'comment' or exists (select 1 from public.spec_comments c where c.org_id = spec_search_chunks.org_id and c.id = spec_search_chunks.object_id));
-- that somebody changed who reads a thread is said to everybody: a page that shows it reads its threads again
create policy members_only on spec_activity as restrictive for select to nexgile_app
  using ((select public.no_guest()) or case
    when verb = 'specs.comment.audience_changed' then true
    when object_type in ('spec_comment_thread', 'spec_comment') then
      exists (select 1 from public.spec_comment_threads t where t.org_id = spec_activity.org_id and t.id = (spec_activity.data ->> 'thread_id')::uuid)
    when object_type = 'spec_attachment' and data ->> 'target_type' = 'comment' then
      exists (select 1 from public.spec_comments c where c.org_id = spec_activity.org_id and c.id = (spec_activity.data ->> 'target_id')::uuid)
    else true end);

alter policy guest_read on spec_comment_threads
  using (nullif(current_setting('app.guest_org_id', true), '') is not null and not members_only and document_id in (select d.document_id from guest_documents() d));

create or replace function guest_people() returns table (user_id uuid)
language sql stable security definer set search_path = pg_catalog, public as $$
  with docs as materialized (select document_id, spec_id, kind from public.guest_documents()),
    stay as materialized (select org_id, user_id, guest_id from public.guest_stay()),
    threads as materialized (
      select t.id, t.created_by, t.resolved_by, t.rated_by from docs d join public.spec_comment_threads t on t.document_id = d.document_id where not t.members_only)
  select s.user_id from stay s
  union select g.invited_by from stay s join public.org_guests g on g.id = s.guest_id
  union select gr.created_by from stay s join public.org_guest_grants gr on gr.org_id = s.org_id and gr.guest_id = s.guest_id
  union select x.person from threads t cross join lateral (values (t.created_by), (t.resolved_by), (t.rated_by)) x (person)
  union select c.author_user_id from threads t join public.spec_comments c on c.thread_id = t.id
  union select x.person from docs d join public.spec_phase_approvals a on a.spec_id = d.spec_id and a.phase = d.kind
    cross join lateral (values (a.user_id), (a.for_user_id)) x (person)
$$;

-- The search in Specs reads the passages past the policies (0160), so it asks for itself. As in 0379 otherwise.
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
  -- the skills that every project is given from the catalogue (0108): none of them is what the company wrote
  given as materialized (
    select d.id from public.spec_documents d
    where d.org_id = (select org.id from org) and d.project_id = any(p_projects) and d.skill_source is not null and d.deleted_at is null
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
    where c.tsv @@ p_english and array[c.org_id] @> array[(select org.id from org)] and (p_configs is null or c.search_words is null)
      and (c.org_id = (select org.id from org)) is true and (c.project_id = any(p_projects)) is true
    union all
    select c.id, c.object_type, c.object_id, c.project_id, c.document_id, c.spec_id, c.anchor, c.text, c.search_words, l.config
    from languages l
    join public.spec_search_chunks c on c.search_words @@ l.query and array[c.org_id] @> array[(select org.id from org)]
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
      (m.object_type = 'document' and m.document_id in (select given.id from given)) as is_given,
      coalesce(m.words @@ a.heading
        or (m.object_type in ('work_item', 'test_case')
          and to_tsvector((case m.config when 'tsv' then 'english' else m.config end)::regconfig, split_part(m.text, E'\n', 1)) @@ a.query), false) as title_hit,
      coalesce(ts_rank_cd(m.words, a.query), 0) as score
    from matched m
    join asked a on a.config = m.config
    where (p_types is null or m.object_type = any(p_types))
      -- 0417: a comment that only members read is no hit of a guest
      and (m.object_type <> 'comment' or (select public.no_guest()) or exists (
        select 1 from public.spec_comments sc join public.spec_comment_threads t on t.org_id = sc.org_id and t.id = sc.thread_id
        where sc.org_id = (select org.id from org) and sc.id = m.object_id and not t.members_only))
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
    order by key_hit desc, slug_hit desc, is_given, title_hit desc, score desc, id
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
  order by p.key_hit desc, p.slug_hit desc, p.is_given, p.title_hit desc, p.score desc, p.id
$$;
