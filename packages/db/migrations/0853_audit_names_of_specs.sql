-- QAL (#2522): the audit log says what an entry about Specs is about, as it does for Studio since 0848_audit_names.sql (docs/cloud/audit-log.md, "What an entry is about";
-- apps/platform-api/src/audit/named-in-specs.ts).
--
-- audit_names gets the project of Specs that a name belongs to. Who may not open the project, or only a part of it, reads no name of it, and the names go with the project when it is
-- deleted for good. The name of a project itself stays when everybody in the organisation could open it.
--
-- Kept is what a thing was called when it was deleted for good, and the name of before when it was given another one. Not kept:
--   - anything of somebody's private area;
--   - files of Knowledge, their pages and attachments: not everybody may open each of them, and a file is deleted for good to have it forgotten;
--   - the words of customers (feedback), for the same reason;
--   - what only its maker sees (a view or a drawing that nobody else has), and a list of demands that only some people see;
--   - what goes together with its project.
--
-- Expand only: a nullable column without a default, and triggers that write for the release before this one too.
alter table audit_names add column spec_project_id uuid;
alter table audit_names add constraint audit_names_spec_project_fkey foreign key (spec_project_id) references spec_projects(id) on delete cascade not valid;
alter table audit_names validate constraint audit_names_spec_project_fkey;
-- Its index is 0854_audit_names_project_index.sql.

create policy area_limit on audit_names as restrictive for select to nexgile_app
  using ((select area_open()) or spec_project_id is null or spec_project_id <> all ((select array(select area_projects()))::uuid[]));
create policy private_area on audit_names as restrictive for select to nexgile_app
  using ((select private_areas_open()) or spec_project_id is null or spec_project_id not in (select private_areas_shut()));

-- The first argument is the column of the name, the second what stands before the number by which people know the thing (`TC-` of TC-3).
create function audit_spec_name_keep() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  thing uuid;
  called text;
  project uuid;
  is_ready boolean := true;
begin
  if tg_table_name = 'quality_entries' then
    -- Of what comes with the product, only the changes of an organisation are here, under its name there
    if old.entry_id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
    thing := old.entry_id::uuid;
  else
    thing := old.id;
  end if;
  if tg_table_name = 'programme_releases' then
    project := old.programme_id;
  elsif tg_table_name = 'demands' then
    select l.project_id into project from public.demand_lists l where l.org_id = old.org_id and l.id = old.list_id and not l.is_limited;
    is_ready := project is not null;
  elsif tg_table_name in ('knowledge_connections', 'knowledge_labels', 'repository_templates', 'publish_targets', 'organization_topics', 'approval_policy_templates', 'tracker_mappings', 'quality_entries') then
    project := null;
  else
    project := old.project_id;
  end if;
  -- What goes with its project, and what is in somebody's private area
  if not is_ready or project is not null and not exists (select 1 from public.spec_projects p where p.org_id = old.org_id and p.id = project and p.kind <> 'private') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'spec_documents' then
    is_ready := old.kind <> 'knowledge';
    if old.spec_id is not null then
      -- "Requirements" is of a spec, and the spec is deleted before its documents
      select s.title || ': ' || old.title into called from public.specs s where s.org_id = old.org_id and s.id = old.spec_id;
      if called is null then
        select n.name || ': ' || old.title into called from public.audit_names n where n.org_id = old.org_id and n.id = old.spec_id and n.until = now() and n.is_gone;
      end if;
    end if;
    called := coalesce(called, old.title);
  elsif tg_table_name = 'work_items' then
    select p.key || '-' || old.number || ' ' || old.title into called from public.spec_projects p where p.org_id = old.org_id and p.id = project;
  elsif tg_table_name = 'demands' then
    called := ltrim(coalesce(old.number, '') || ' ' || coalesce(nullif(old.title, ''), old.body));
  elsif tg_table_name = 'quality_entries' then
    called := coalesce(old.content #>> '{name,en}', old.content #>> '{name,de}', old.content #>> '{name,fr}');
    if tg_op = 'UPDATE' then
      is_ready := called is distinct from coalesce(new.content #>> '{name,en}', new.content #>> '{name,de}', new.content #>> '{name,fr}');
    end if;
  elsif tg_table_name = 'organization_topics' then
    called := old.content ->> 'name';
    if tg_op = 'UPDATE' then
      is_ready := called is distinct from new.content ->> 'name';
    end if;
  else
    execute format('select ($1).%I', tg_argv[0]) into called using old;
    if tg_nargs > 1 then
      called := tg_argv[1] || old.number || ' ' || called;
    elsif tg_table_name = 'demand_lists' then
      is_ready := not old.is_limited;
    elsif tg_table_name = 'spec_saved_views' then
      is_ready := old.shared;
    elsif tg_table_name = 'spec_drawings' then
      is_ready := exists (select 1 from public.spec_drawing_versions v where v.org_id = old.org_id and v.drawing_id = old.id and v.kept_at is not null);
    elsif tg_table_name = 'knowledge_deletions' then
      is_ready := old.kind = 'folder' and not exists (select 1 from public.demand_lists l where l.org_id = old.org_id and l.is_limited);
    elsif tg_table_name = 'knowledge_folders' then
      is_ready := old.created_by is not null and not exists (select 1 from public.demand_lists l where l.org_id = old.org_id and l.is_limited);
    end if;
  end if;
  called := btrim(called);
  if is_ready and called <> '' and exists (select 1 from public.organizations o where o.id = old.org_id and o.deleted_at is null) then
    insert into public.audit_names (org_id, id, until, name, is_gone, spec_project_id)
    values (old.org_id, thing, now(), left(called, 500), tg_op = 'DELETE', project)
    on conflict (org_id, id, until) do update set is_gone = audit_names.is_gone or excluded.is_gone;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
revoke all on function audit_spec_name_keep() from public;

-- A project or a programme. While it is there its old names belong to it.
create function audit_spec_project_name_keep() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if old.kind in ('project', 'programme') and (tg_op = 'UPDATE' or old.visibility = 'organisation')
    and exists (select 1 from public.organizations o where o.id = old.org_id and o.deleted_at is null) then
    insert into public.audit_names (org_id, id, until, name, is_gone, spec_project_id)
    values (old.org_id, old.id, now(), left(old.name, 500), tg_op = 'DELETE', case when tg_op = 'UPDATE' then old.id end)
    on conflict (org_id, id, until) do nothing;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
revoke all on function audit_spec_project_name_keep() from public;

create trigger audit_name_keep_deleted before delete on spec_projects for each row execute function audit_spec_project_name_keep();
create trigger audit_name_keep_renamed before update of name on spec_projects for each row when (old.name is distinct from new.name) execute function audit_spec_project_name_keep();

do $$
declare
  one record;
begin
  for one in
    select * from (values
      ('specs', 'title', null), ('spec_documents', 'title', null), ('work_items', 'title', null), ('demands', 'title', null), ('demand_lists', 'name', null),
      ('test_cases', 'title', 'TC-'), ('test_bugs', 'title', 'BUG-'), ('open_points', 'title', 'OP-'), ('change_requests', 'title', 'CR-'), ('feedback_themes', 'title', 'THM-'),
      ('test_runs', 'name', null), ('test_data_sets', 'name', null), ('ai_test_sets', 'name', null), ('spec_releases', 'name', null), ('programme_releases', 'name', null),
      ('spec_terms', 'term', null), ('spec_project_phases', 'name', null), ('spec_design_categories', 'name', null), ('spec_saved_views', 'name', null), ('spec_drawings', 'title', null),
      ('feedback_senders', 'name', null), ('knowledge_folders', 'name', null), ('knowledge_deletions', 'name', null), ('knowledge_sources', 'name', null), ('knowledge_connections', 'name', null),
      ('knowledge_labels', 'name', null), ('parity_plans', 'name', null), ('cutover_plans', 'name', null), ('product_merges', 'name', null), ('old_systems', 'name', null), ('old_spec_plans', 'name', null),
      ('lost_programs', 'name', null), ('config_tables', 'name', null), ('usage_lists', 'name', null), ('code_imports', 'name', null), ('question_sets', 'title', null), ('project_requests', 'title', null),
      ('shared_requirements', 'title', null), ('urgent_fixes', 'body', null), ('automations', 'name', null), ('skill_proposals', 'name', null), ('tracker_projects', 'name', null), ('repository_templates', 'full_name', null), ('publish_targets', 'name', null),
      ('approval_policy_templates', 'name', null), ('organization_topics', 'content', null), ('quality_entries', 'content', null), ('tracker_mappings', 'name', null)
    ) t (name, called, before)
  loop
    execute format('create trigger audit_name_keep_deleted before delete on %I for each row execute function audit_spec_name_keep(%s)', one.name, concat_ws(', ', quote_literal(one.called), quote_literal(one.before)));
    -- What a customer asks for, and what a fix is for, is a text and no name: a new wording is no new name
    continue when one.name in ('demands', 'urgent_fixes');
    execute format('create trigger audit_name_keep_renamed before update of %I on %I for each row when (old.%I is distinct from new.%I) execute function audit_spec_name_keep(%s)',
      one.called, one.name, one.called, one.called, concat_ws(', ', quote_literal(one.called), quote_literal(one.before)));
  end loop;
end
$$;
