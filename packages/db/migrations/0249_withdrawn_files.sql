-- TRC-3 (#930): files whose original was archived, deleted or taken out of reach (apps/platform-api/src/knowledge/withdrawals,
-- docs/specs/knowledge.md).
--
-- knowledge_files.source_state is `withdrawn` for them since 0152, also for an uploaded file that a person marked. While it is:
--   withdrawn_at, withdrawn_reason: since when and why. No reason: the source only says that the original is not there any
--   more. `no_access`: the connection may not read it any more, which is not the same as deleted; `out_of_scope`: it is still
--   there, but not among the files that were chosen; `no_longer_applies` is a person's.
--   withdrawn_by, withdrawn_note: who marked it by hand, and what they wrote about it.
--   withdrawn_told_at: when the people whose requirements rest on it were told; null: not yet. A file that is current again
--   keeps all of this until the job `knowledge.source_changed` closed what was asked, and took it away.
--
-- The functions of the search get two parameters in functions beside the old ones, which answer as before. `p_aside` says what
-- sets a file aside: `replaced` by another one (REG-2), `withdrawn`, or both. `p_standing`: `counts` finds the files that
-- nothing sets aside, `replaced` and `withdrawn` only those, null all.
--
-- Expand only. The files that are withdrawn already have been so since their last change at the latest; nobody is told of them now.
alter table knowledge_files
  add column withdrawn_at timestamptz,
  add column withdrawn_reason text check (withdrawn_reason in ('archived', 'deleted', 'out_of_scope', 'no_access', 'no_longer_applies')),
  add column withdrawn_by uuid references users (id) on delete set null,
  add column withdrawn_note text check (char_length(withdrawn_note) between 1 and 500),
  add column withdrawn_told_at timestamptz;
update knowledge_files set withdrawn_at = updated_at, withdrawn_told_at = now() where source_state = 'withdrawn';

create function knowledge_search_languages(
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
    where r.n <= p_hits_per_file and f.status in ('ready', 'uploading', 'processing', 'held')
    order by preferred desc, r.score desc, r.file_id, r.n
    limit p_limit
  )
  select p.file_id, p.name, c.version, p.project_id, c.heading_path, c.text, p.score
  from page p
  join public.knowledge_chunks c on c.id = p.id and c.org_id = nullif(current_setting('app.org_id', true), '')::uuid
  order by p.preferred desc, p.score desc, p.file_id, p.n
$$;

create function knowledge_search_meaning(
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
        where c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s)
          and ($8 is null or $8 = %4$s)
        offset 0
      ) c
      join public.knowledge_chunk_vectors v on v.chunk_id = c.id and v.model = $5
      where v.org_id = $2 and cardinality(v.embedding) = %2$s
      order by 2 limit $6
    $q$, v_type, v_length, v_status, v_standing);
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
          where c.id = v.chunk_id and c.org_id = $2 and (($3 and c.project_id is null) or c.project_id = $4) and f.status in (%3$s)
            and ($8 is null or $8 = %4$s)
        )
      order by v.embedding::%1$s <=> $1::%1$s limit $6
    $q$, v_type, v_length, v_status, v_standing);
  end if;
  return query execute format($q$
    with near as materialized (%s)
    select f.id, f.name, c.version, f.project_id, c.heading_path, c.text, (1 - n.distance)::real
    from near n
    join public.knowledge_chunks c on c.id = n.chunk_id and c.org_id = $2
    join public.knowledge_files f on f.id = c.file_id and f.org_id = $2
    where 1 - n.distance >= $7
    order by n.distance, c.id
  $q$, v_near) using p_question, v_org, p_org_files, p_project_id, p_model, p_nearest, p_least, p_standing, p_aside;
exception when others then
  raise warning 'knowledge_search_meaning: % (%)', sqlerrm, sqlstate;
end
$$;

revoke all on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer, text[], text) from public;
grant execute on function knowledge_search_languages(tsquery, text[], tsquery[], boolean, uuid, uuid[], integer, integer, text[], text) to nexgile_app;
revoke all on function knowledge_search_meaning(text, real[], boolean, uuid, integer, real, text[], text, integer) from public;
grant execute on function knowledge_search_meaning(text, real[], boolean, uuid, integer, real, text[], text, integer) to nexgile_app;
