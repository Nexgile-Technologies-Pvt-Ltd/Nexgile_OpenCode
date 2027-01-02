-- QAL (#2522): of what is in the app store and not approved only its author and those who decide about it know. So its title is not kept for everybody who reads the log when somebody takes it
-- back, which deletes an entry of which nothing was approved. The same for what was sent to other organisations and that nobody there saw (apps/platform-api/src/audit/named.ts).
--
-- The function of 0848_audit_names.sql, with a look at the state of a version in these two tables and nowhere else. Expand only.
create or replace function audit_name_keep() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  was jsonb := to_jsonb(old);
  called text := was ->> tg_argv[0];
  project uuid := (was ->> 'project_id')::uuid;
  -- A unit is seen by whoever sees it
  unit uuid := case when tg_table_name = 'org_units' then old.id else (was ->> 'unit_id')::uuid end;
begin
  if tg_op = 'UPDATE' and called is not distinct from to_jsonb(new) ->> tg_argv[0] then return new; end if;
  if tg_table_name = 'studio_store_entries' then
    -- It is there without the project that it came from
    project := null;
    select v.title into called from public.studio_store_versions v where v.org_id = old.org_id and v.entry_id = old.id and v.state = 'approved' order by v.number desc limit 1;
  elsif tg_table_name = 'studio_given_projects' then
    select v.title into called from public.studio_given_versions v where v.org_id = old.org_id and v.given_id = old.id and v.state in ('approved', 'ended') order by v.number desc limit 1;
  elsif tg_table_name = 'studio_texts' then
    select v.title into called from public.studio_text_versions v where v.org_id = old.org_id and v.text_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  elsif tg_table_name = 'studio_decision_tables' then
    select v.title into called from public.studio_decision_table_versions v where v.org_id = old.org_id and v.table_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  elsif tg_table_name = 'studio_judges' then
    select v.title into called from public.studio_judge_versions v where v.org_id = old.org_id and v.judge_id = old.id order by (v.state = 'open') desc, v.version desc limit 1;
  end if;
  -- Without a version that says its title it has the short name of the files only
  called := coalesce(called, was ->> 'name');
  if called is not null and called <> ''
    and exists (select 1 from public.organizations o where o.id = old.org_id and o.deleted_at is null)
    and (project is null or exists (select 1 from public.studio_projects p where p.org_id = old.org_id and p.id = project)) then
    insert into public.audit_names (org_id, id, until, name, is_gone, project_id, unit_id)
    values (old.org_id, old.id, now(), left(called, 500), tg_op = 'DELETE', project, unit)
    on conflict (org_id, id, until) do update set is_gone = audit_names.is_gone or excluded.is_gone;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;
revoke all on function audit_name_keep() from public;

-- What was kept since 0848 of an entry that went when its only version was taken back. One that an Owner or Admin deleted was approved once, and everybody saw it.
delete from audit_names n
where n.is_gone
  and exists (select 1 from audit_events e where e.org_id = n.org_id and e.target_id = n.id::text and length(e.target_id) <= 200 and e.action = 'studio.store.taken_back')
  and not exists (select 1 from audit_events e where e.org_id = n.org_id and e.target_id = n.id::text and length(e.target_id) <= 200 and e.action = 'studio.store.deleted');
