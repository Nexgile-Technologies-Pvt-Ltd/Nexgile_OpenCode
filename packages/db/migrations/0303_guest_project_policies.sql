-- SGN-10 (#1084): the policy `guest_limit`, on every table of an organisation that is not about one project (the migration guest_projects has the rule,
-- docs/adr/0028-guests-of-a-project.md the reasons).
--
-- `area_limit` (the migration project_area_policies) closes every project but theirs for a guest of a project, since `area_projects()` answers those now. This one
-- closes what belongs to the organisation: its members, settings, connections, workspaces and money. It is restrictive and answers
-- for the person of the transaction, as that one does; for everybody else it costs one look at an index a statement.
--
-- A new table with an `org_id` needs one of the two, or a reason not to have it: `src/specs/guests/__tests__/guest-tables.integration.ts`
-- fails until then.
--
-- Expand only: new policies, and one more condition in some.

do $$
declare
  r record;
begin
  -- What a guest of a project sees of each. `null`: nothing.
  for r in select * from (values
    ('spec_projects', 'id in (select public.guest_own_projects())'),
    ('spec_project_members', 'project_id in (select public.guest_own_projects())'),
    ('spec_work_item_statuses', 'project_id in (select public.guest_own_projects())'),
    ('memberships', 'user_id in (select public.guest_project_people())'),
    ('org_guests', 'user_id in (select public.guest_project_people())'),
    ('api_tokens', 'user_id = (select public.area_viewer())'),
    ('notification_preferences', 'user_id = (select public.area_viewer())'),
    ('source_sign_ins', 'user_id = (select public.area_viewer())'),
    ('abuse_signals', null), ('approval_policy_templates', null), ('audit_export_locks', null), ('billing_customers', null), ('billing_subscriptions', null),
    ('billing_usage_reports', null), ('data_exports', null), ('design_standard_settings', null), ('file_transfers', null), ('feature_comparison_features', null), ('feature_comparisons', null), ('gateway_connections', null),
    ('git_install_attempts', null), ('git_installations', null), ('git_token_credentials', null), ('invitations', null), ('knowledge_connections', null),
    ('knowledge_never_copied', null), ('library_settings', null), ('library_skill_installs', null), ('library_skill_versions', null), ('library_skills', null),
    ('org_domains', null), ('org_git_settings', null), ('org_guest_settings', null), ('org_identity_providers', null), ('organization_topics', null),
    ('person_deputies', null), ('publish_targets', null), ('quality_entries', null), ('repositories', null), ('repository_templates', null), ('repository_trees', null),
    ('runner_credentials', null), ('runner_deliveries', null), ('runner_events', null), ('runner_heartbeats', null), ('runner_instances', null),
    ('runner_watches', null), ('secrets', null), ('spec_github_deliveries', null), ('sso_break_glass_uses', null), ('tracker_people', null),
    ('tracker_writers', null), ('workspace_access', null), ('workspace_events', null), ('workspace_keys', null), ('workspace_repositories', null), ('workspaces', null)
  ) v(name, shown) loop
    execute format('create policy guest_limit on %I as restrictive for select to nexgile_app using ((select public.guest_open())%s)', r.name, case when r.shown is null then '' else ' or ' || r.shown end);
  end loop;

  -- Somebody's name and address, wherever a row names them.
  create policy guest_limit on users as restrictive for select to nexgile_app
    using ((select public.guest_open()) or id in (select public.guest_project_people()));

  -- The name and address of an organisation somebody works in as a guest, beside those they are a member of (0005_orgs.sql).
  create policy guest_role_read on organizations for select using (id in (select g.org_id from public.guest_role_projects() g));

  -- What belongs to the organisation and to no project, in the tables that hold both.
  for r in
    select c.relname as name, pg_get_expr(p.polqual, p.polrelid) as shown
    from pg_policy p join pg_class c on c.oid = p.polrelid
    where p.polname = 'area_limit' and pg_get_expr(p.polqual, p.polrelid) like '%(project_id IS NULL)%'
  loop
    execute format('alter policy area_limit on %I using (%s)', r.name, replace(r.shown, '(project_id IS NULL)', '((project_id IS NULL) AND ( SELECT public.guest_open()))'));
  end loop;
end $$;
