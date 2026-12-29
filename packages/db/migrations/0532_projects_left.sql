-- QAL-2 (#1955): the inbox leaves out what belongs to a private project that the person cannot open any more (docs/cloud/notifications.md). Somebody who
-- changed the team kept "Work item assigned to you" and the like, counted as unread, and each of them led to "Page not found". They are hidden, not
-- deleted: with a role on the project they are there again, as after somebody comes back to an organisation.
--
-- Expand only: a new function.

-- The private projects that are shut to a person, in the transaction of a person, which has no organisation: for the list of their notifications. Each of
-- them twice, by what a notification names it with: its id, and its organisation's id with its key.
create function spec_projects_shut_to(p_user uuid) returns setof text
language sql stable parallel safe security definer set search_path = pg_catalog, public rows 100 as $$
  select unnest(array[p.id::text, p.org_id::text || '/' || p.key])
  from public.memberships m join public.spec_projects p on p.org_id = m.org_id
  where m.user_id = p_user and m.role not in ('owner', 'admin') and p.kind in ('project', 'programme') and p.visibility = 'private'
    and p.id not in (select r.project_id from public.spec_project_members r where r.user_id = p_user union all select a.project_id from public.spec_project_area_members a where a.user_id = p_user)
$$;
revoke all on function spec_projects_shut_to(uuid) from public;
grant execute on function spec_projects_shut_to(uuid) to nexgile_app;
