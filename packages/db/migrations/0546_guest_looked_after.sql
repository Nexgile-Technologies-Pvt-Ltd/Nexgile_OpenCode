-- SGN-10 (#1865): a guest of a project sees the names of the people who work in it (guest_project_people, the migration guest_projects). An
-- Owner or Admin of the organisation works in every project of it without a role on one. Until such a person did something in the guest's
-- project, the guest read "Former member" where they look after a work item, and could not know who that is.
--
-- guest_looked_after answers who of `p_people` was given something in these projects that a guest sees: a work item, a test, a run, a bug, an
-- open point, a difference or a term. It is asked for Owners and Admins only: whoever else can be given something has a role there.
--
-- The policies ask it once a statement, so it reads by index only: without `enable_seqscan = off` the planner read 100,000 work items for each
-- Admin, because one of them is found soon where many have one. With 10,000 members, 50 of them Admins, a call takes 3 ms.
--
-- Who ticked a line of a work item (line_tests) was shown by the list of the items of somebody's part alone. A guest of a whole project, and a
-- member with a part of one project and a role on another, could neither see a tick there nor set one. It is shown with its item now, as the
-- labels of an item are (`work_item_label_links`).
--
-- Expand only: a new function, one more part of an old one, whose signature stays, and a policy that shows more. The way back is the body of
-- guest_projects and the policy of line_tests.

create function guest_looked_after(p_org uuid, p_projects uuid[], p_people uuid[]) returns setof uuid
language plpgsql stable set search_path = pg_catalog, public set plan_cache_mode = force_custom_plan set enable_seqscan = off as $$
begin
  -- one after the other, until one says yes
  return query select p from unnest(p_people) p where coalesce(
    (select true from public.work_items t where t.org_id = p_org and t.project_id = any (p_projects) and t.assignee_user_id = p limit 1),
    (select true from public.open_points t where t.org_id = p_org and t.project_id = any (p_projects) and t.owner_user_id = p limit 1),
    (select true from public.test_cases t where t.org_id = p_org and t.project_id = any (p_projects) and t.default_assignee_id = p limit 1),
    (select true from public.test_runs t where t.org_id = p_org and t.project_id = any (p_projects) and t.owner_id = p limit 1),
    (select true from public.test_bugs t where t.org_id = p_org and t.project_id = any (p_projects) and t.assignee_id = p limit 1),
    (select true from public.drift_differences t where t.org_id = p_org and t.project_id = any (p_projects) and t.responsible_user_id = p limit 1),
    (select true from public.drift_differences t where t.org_id = p_org and t.project_id = any (p_projects) and t.asked_user_id = p limit 1),
    (select true from public.test_executions t where t.org_id = p_org and t.project_id = any (p_projects) and t.tester_id = p limit 1),
    -- has no index by person: read once for all of them
    p in (select t.owner_user_id from public.spec_terms t where t.org_id = p_org and t.project_id = any (p_projects) and t.owner_user_id is not null));
end
$$;
revoke all on function guest_looked_after(uuid, uuid[], uuid[]) from public;

create or replace function guest_project_people() returns setof uuid language sql stable security definer set search_path = pg_catalog, public cost 1 rows 50 as $$
  with own as materialized (select o.id from public.guest_own_projects() o (id)), org as materialized (select public.limited_list_org() as id)
  select public.area_viewer()
  union select m.user_id from own o join public.spec_project_members m on m.org_id = (select id from org) and m.project_id = o.id
  union select a.user_id from own o join public.spec_project_area_members a on a.org_id = (select id from org) and a.project_id = o.id
  union select g.user_id from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id join public.org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id
  union select gr.created_by from own o join public.org_guest_grants gr on gr.org_id = (select id from org) and gr.project_id = o.id and gr.created_by is not null
  union select m.user_id from public.memberships m
    where m.org_id = (select id from org) and exists (select 1 from own o join public.spec_activity a on a.org_id = (select id from org) and a.project_id = o.id and a.actor_user_id = m.user_id)
  union select public.guest_looked_after((select id from org), array(select o.id from own o),
    array(select m.user_id from public.memberships m where m.org_id = (select id from org) and m.role in ('owner', 'admin')))
$$;

drop policy area_limit on work_item_ticks;
create policy area_limit on work_item_ticks as restrictive for select to nexgile_app
  using ((select public.area_open()) or exists (select 1 from public.work_items w where w.org_id = work_item_ticks.org_id and w.id = work_item_ticks.work_item_id));
