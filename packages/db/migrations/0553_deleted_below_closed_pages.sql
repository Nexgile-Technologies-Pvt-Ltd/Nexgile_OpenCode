-- KNW-2 (#1941): what was deleted below a page that only some people may open stays theirs alone until it is gone for good. Its folder goes with it
-- (0488_knowledge_deletions.sql), so nothing said any more that it had been below that page: the file, its document and its comments were there for
-- everybody who reads the project, and the history of the project named them. The list of deleted things never told of them.
--
-- Expand only: a function as 0447_knowledge_pages_in_pages.sql made it, with the second question at its end.

create or replace function hidden_knowledge_files_of(p_user uuid) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_org constant uuid := public.limited_list_org();
  v_own uuid[];
  v_all uuid[];
begin
  if p_user is null then return '{}'; end if;
  select coalesce(array_agg(distinct f.id), '{}') into v_own
  from public.demand_lists l cross join lateral unnest(l.file_ids) f(id)
  where l.org_id = v_org and l.is_limited
    and not exists (
      select 1 from public.demand_list_members m join public.demand_lists o on o.org_id = m.org_id and o.id = m.list_id and o.is_limited
      where m.org_id = l.org_id and m.user_id = p_user and f.id = any (o.file_ids));
  if v_own = '{}' then return v_own; end if;
  v_all := v_own;
  if exists (select 1 from public.knowledge_folders k where k.org_id = v_org and k.page_id = any (v_own)) then
    v_all := (
      with recursive shut (id) as (
        select k.id from public.knowledge_folders k join public.knowledge_files f on f.org_id = k.org_id and f.id = k.page_id and f.folder_id = k.id
        where k.org_id = v_org and k.page_id = any (v_own)
        union
        select k.id from shut s join public.knowledge_folders k on k.org_id = v_org and k.parent_id = s.id
      )
      select array_agg(h.id) from (
        select unnest(v_own) as id
        union
        select f.id from shut s join public.knowledge_files f on f.org_id = v_org and f.folder_id = s.id
      ) h);
  end if;
  -- what was deleted below such a page, and what went together with one: as the list of deleted things leaves out the whole of it
  return v_all || array(
    select f.id from public.knowledge_deletions d join public.knowledge_files f on f.org_id = v_org and f.deletion_id = d.id
    where d.org_id = v_org and f.id <> all (v_all)
      and (d.above && v_own or exists (select 1 from public.knowledge_files x where x.org_id = v_org and x.deletion_id = d.id and x.id = any (v_own))));
end
$$;
