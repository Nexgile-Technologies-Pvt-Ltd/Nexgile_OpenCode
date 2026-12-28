-- KNW-2 (#1941): pages inside pages, and a free order (apps/platform-api/src/knowledge/tree/, docs/specs/knowledge.md#pages-inside-pages).
--
-- knowledge_folders.page_id: the page of the folder, a note that is in it: what is in the folder is below that page. Null, or a note
-- that is in another folder by now: a folder without text, as every folder was. The folder keeps its id when it gets a page, and the
-- page keeps its own when it gets others below it, so no address changes.
-- knowledge_folders.position, knowledge_files.position: where it stands among what is in the same folder, as a key between those of its
-- neighbours (packages/spec-model/src/order-key.ts). Null: after those that have one, folders first, each by name.
--
-- hidden_knowledge_files_of: a page that only some people read is there for them alone, and so is everything below it.
-- hidden_pages_in: how many pages right in a folder (null: at the top) the person of the transaction may not read for that reason. It says
-- the number and nothing else; what a connected source keeps from somebody is not counted, and is not told of.
--
-- Expand only: three nullable columns, metadata only. The release before this one shows a page that holds others as a note in its folder.
alter table knowledge_folders add column page_id uuid;
alter table knowledge_folders add column position text collate "C";
alter table knowledge_files add column position text collate "C";
alter table knowledge_folders
  add constraint knowledge_folders_page_fk foreign key (org_id, page_id) references knowledge_files (org_id, id) on delete set null (page_id) not valid,
  add constraint knowledge_folders_position_check check (char_length(position) <= 64 and position ~ '^[0-9a-z]*[1-9a-z]$') not valid;
alter table knowledge_files
  add constraint knowledge_files_position_check check (char_length(position) <= 64 and position ~ '^[0-9a-z]*[1-9a-z]$') not valid;
alter table knowledge_folders validate constraint knowledge_folders_page_fk;
alter table knowledge_folders validate constraint knowledge_folders_position_check;
alter table knowledge_files validate constraint knowledge_files_position_check;

-- Every question about knowledge files asks this once for each time it names them, so an organisation without such lists, and one whose
-- limited files are no pages with others below, gets its answer from the first question. In plpgsql, which keeps its plans.
create or replace function hidden_knowledge_files_of(p_user uuid) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_org constant uuid := public.limited_list_org();
  v_own uuid[];
begin
  if p_user is null then return '{}'; end if;
  select coalesce(array_agg(distinct f.id), '{}') into v_own
  from public.demand_lists l cross join lateral unnest(l.file_ids) f(id)
  where l.org_id = v_org and l.is_limited
    and not exists (
      select 1 from public.demand_list_members m join public.demand_lists o on o.org_id = m.org_id and o.id = m.list_id and o.is_limited
      where m.org_id = l.org_id and m.user_id = p_user and f.id = any (o.file_ids));
  if v_own = '{}' or not exists (select 1 from public.knowledge_folders k where k.org_id = v_org and k.page_id = any (v_own)) then return v_own; end if;
  return (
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
end
$$;

-- As 0293 made it. Asked as often as the one above, it planned its whole question each time, also for who has no part of any project, which
-- is almost everybody: 5 ms for every time a question names the files. They get their answer first.
create or replace function area_hidden_files_of(p_user uuid) returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_org constant uuid := public.limited_list_org();
begin
  if p_user is null or not exists (select 1 from public.spec_project_area_members a where a.org_id = v_org and a.user_id = p_user) then return '{}'; end if;
  return (
    select coalesce(array_agg(f.id), '{}') from public.area_projects_of(p_user) a
    join public.knowledge_files f on f.org_id = v_org and f.project_id = a.project_id
    where f.id not in (select s.file_id from public.area_files_of(p_user) s));
end
$$;

-- The documents of the notes that the person of the transaction may not read: a page is its file and its document, and whoever does not
-- get the one does not get the other.
create function hidden_knowledge_documents() returns uuid[]
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_files constant uuid[] := public.hidden_knowledge_files_of(public.limited_list_viewer());
begin
  if v_files = '{}' then return v_files; end if;
  return (select coalesce(array_agg(f.document_id), '{}') from public.knowledge_files f where f.org_id = public.limited_list_org() and f.id = any (v_files) and f.document_id is not null);
end
$$;
revoke all on function hidden_knowledge_documents() from public;
grant execute on function hidden_knowledge_documents() to nexgile_app;
create policy limited_people on spec_documents as restrictive for select to nexgile_app
  using (kind <> 'knowledge' or id <> all ((select public.hidden_knowledge_documents())::uuid[]));

create function hidden_pages_in(p_project uuid, p_folder uuid) returns integer
language sql stable security definer set search_path = pg_catalog, public as $$
  with hidden (ids) as (select public.hidden_knowledge_files_of(public.limited_list_viewer()))
  select ((select count(*) from hidden h, public.knowledge_files f
      where f.org_id = public.limited_list_org() and f.project_id is not distinct from p_project and f.folder_id is not distinct from p_folder
        and f.kind = 'note' and f.source_id is null and f.status <> 'deleted' and f.id = any (h.ids)
        and not exists (select 1 from public.knowledge_folders k where k.org_id = f.org_id and k.id = f.folder_id and k.page_id = f.id))
    + (select count(*) from hidden h, public.knowledge_folders k join public.knowledge_files f on f.org_id = k.org_id and f.id = k.page_id and f.folder_id = k.id
      where k.org_id = public.limited_list_org() and k.project_id is not distinct from p_project and k.parent_id is not distinct from p_folder and f.id = any (h.ids)))::integer
$$;
revoke all on function hidden_pages_in(uuid, uuid) from public;
grant execute on function hidden_pages_in(uuid, uuid) to nexgile_app;
