-- SGN-7 (#1081): the policy `area_limit`, on every table that holds something of a project (the migration before this
-- one has the rule, docs/adr/0027-project-areas.md the reasons).
--
-- It is restrictive: it takes away from what org_isolation shows, so a query that forgets the parts shows too little and never
-- too much. As `limited_people` of 0257 it answers for the person of the transaction; a transaction without one is a job of the
-- platform, which sees every row, and what a job tells a person is checked for that person first (`area_documents_of`).
--
-- A table of which no row belongs to a part (automations, releases, feedback, …) shows nothing of that project. A new table with a
-- `project_id`, or one that hangs on such a table, needs the policy or a reason not to have it:
-- `apps/platform-api/src/specs/areas/__tests__/tables.integration.ts` fails until then.
--
-- For everybody without a part it costs one look at an index a statement (`area_open`, an InitPlan), and nothing a row.
--
-- Expand only: new policies. Each takes its table's lock for a moment and all are kept until the end, some tenths of a second.

do $$
declare
  v_doc constant text := 'document_id in (select public.area_documents())';
  v_spec constant text := 'spec_id in (select public.area_specs())';
  v_item constant text := 'item_id in (select public.area_items())';
  v_case constant text := 'case_id in (select public.area_cases())';
  v_open text;
  r record;
begin
  -- What of a project each table shows somebody who sees a part of it. `null`: nothing.
  for r in select * from (values
    ('specs', 'id in (select public.area_specs())'),
    ('spec_documents', 'id in (select public.area_documents()) or spec_id in (select public.area_specs()) or (kind = ''feature'' and parent_id in (select public.area_documents()))'),
    ('spec_document_versions', v_doc), ('spec_document_links', v_doc), ('spec_document_mentions', v_doc), ('spec_document_shares', v_doc),
    ('spec_comment_threads', v_doc), ('spec_suggestions', v_doc), ('spec_past_versions', v_doc), ('spec_design_components', v_doc),
    ('requirement_scope', v_doc), ('feature_rules', v_doc), ('feature_rule_prefixes', v_doc),
    -- a source is shown with its file, and an item's context with what it leads to
    ('requirement_sources', v_doc || ' and coalesce(file_id, missing_file_id) is null or ' || v_doc || ' and file_id in (select public.area_files())'),
    ('work_item_context_links', v_item || ' and case when document_id is not null then exists (select 1 from public.spec_documents d where d.org_id = work_item_context_links.org_id and d.id = document_id)
      when kind = ''knowledge_file'' then exists (select 1 from public.knowledge_files f where f.org_id = work_item_context_links.org_id and f.id = target_id) else false end'),
    -- these say what else the item or the test was tied to, by name
    ('work_item_events', v_item || ' and field not in (''parent'', ''dependencies'', ''context'', ''copiedFrom'')'),
    ('test_case_events', v_case || ' and field not in (''workItems'', ''criteria'')'),
    ('source_questions', v_doc || ' and exists (select 1 from public.requirement_sources q where q.org_id = source_questions.org_id and q.id = source_id)'),
    ('spec_document_files', v_doc || ' or ' || v_spec),
    -- a spec that changes features of two parts: only what somebody sees of them
    ('spec_feature_links', v_spec || ' and ' || v_doc),
    ('spec_rule_holds', v_item),
    ('spec_phase_approvals', v_spec), ('spec_phase_reopens', v_spec), ('spec_review_requests', v_spec), ('spec_rule_changes', v_spec || ' and (rule_id is null or exists (select 1 from public.feature_rules r where r.org_id = spec_rule_changes.org_id and r.id = spec_rule_changes.rule_id))'),
    ('work_items', v_spec),
    ('work_item_comments', v_item), ('work_item_links', v_item), ('spec_work_item_shared_chats', v_item),
    ('work_item_dependencies', v_item || ' and waits_for_id in (select public.area_items())'),
    ('work_item_labels', 'id in (select public.area_labels()) or created_by = (select public.area_viewer())'),
    ('spec_project_phases', 'id in (select public.area_phases())'),
    ('test_cases', 'id in (select public.area_cases())'),
    ('test_executions', v_case),
    ('test_comments', 'target_type = ''test_case'' and target_id in (select public.area_cases())'),
    ('knowledge_files', 'id in (select public.area_files()) or attached_to in (select public.area_files())'),
    ('knowledge_chunks', 'file_id in (select public.area_files())'),
    ('spec_attachments', v_doc || ' or (target_type = ''work_item'' and target_id in (select public.area_items())) or (target_type = ''test_case'' and target_id in (select public.area_cases()))'),
    ('spec_search_chunks', v_doc || ' or (object_type = ''work_item'' and object_id in (select public.area_items())) or (object_type = ''test_case'' and object_id in (select public.area_cases()))'),
    -- the person's own steps too: what they do is written in their own transaction. An event has ids and counts, no names.
    ('spec_activity', v_doc || ' or (document_id is null and ' || v_spec || ') or (object_type = ''work_item'' and object_id in (select i::text from public.area_items() i)) or (object_type = ''test_case'' and object_id in (select c::text from public.area_cases() c)) or actor_user_id = (select public.area_viewer())'),
    -- that the system of their own project was switched off (RPL-9): the project says so, and can only be read
    ('parity_closings', 'read_only_project_id in (select public.area_projects())'),
    ('spec_agent_chats', 'user_id = (select public.area_viewer())'),
    ('spec_saved_views', 'owner_user_id = (select public.area_viewer())'),
    ('spec_project_area_members', 'user_id = (select public.area_viewer())'), ('spec_project_area_features', 'user_id = (select public.area_viewer())'),
    ('agent_jobs', null), ('automations', null), ('change_request_decisions', null), ('change_requests', null), ('code_imports', null), ('config_tables', null),
    ('contract_scope_marks', null), ('control_follows', null), ('control_proofs', null), ('control_states', null), ('cutover_plans', null), ('cutover_runs', null), ('cutover_steps', null), ('demand_answers', null), ('demand_lists', null),
    ('demand_list_projects', null), ('demand_requirements', null), ('design_standard_checks', null), ('design_standard_exceptions', null), ('drift_checks', null), ('feature_code_commits', null), ('feature_place_changes', null),
    ('feature_place_states', null), ('feature_recheck_items', null), ('feature_rechecks', null), ('feature_vectors', null), ('feedback_counters', null), ('feedback_forms', null), ('feedback_items', null), ('feedback_links', null),
    ('feedback_quotes', null), ('feedback_theme_cases', null), ('feedback_theme_decisions', null), ('feedback_themes', null), ('figma_files', null),
    ('figma_frames', null), ('guest_invitations', null), ('handover_things', null), ('knowledge_folders', null), ('knowledge_removal_places', null),
    ('knowledge_removals', null), ('knowledge_sources', null), ('open_point_events', null), ('open_point_links', null), ('open_point_sides', null),
    ('open_points', null), ('org_guest_grants', null), ('parity_closing_checks', null), ('parity_closing_dates', null), ('parity_closing_points', null), ('parity_events', null), ('parity_items', null), ('parity_plans', null), ('parity_proposals', null),
    ('parity_records', null), ('parity_run_groups', null), ('parity_run_rules', null), ('parity_runs', null), ('parity_steps', null), ('parity_targets', null), ('product_merge_features', null), ('product_merge_rows', null), ('product_merge_sides', null), ('product_merges', null), ('programme_projects', null), ('programme_release_projects', null), ('project_topic_checks', null), ('project_topics', null),
    ('project_places', null), ('project_requests', null), ('publish_projects', null), ('recovery_areas', null), ('recovery_jobs', null), ('recovery_runs', null), ('repository_creations', null),
    ('requirement_source_code', null), ('requirement_source_config_rows', null), ('requirement_source_files', null), ('requirement_source_frames', null), ('restricted_findings', null),
    ('rule_check_answers', null), ('rule_checks', null), ('scope_plans', null), ('spec_design_categories', null), ('spec_design_files', null), ('spec_exports', null),
    ('spec_impact_marks', null), ('spec_impact_reports', null), ('spec_imports', null), ('spec_migration_rehearsals', null), ('spec_project_copies', null), ('spec_project_repositories', null),
    ('spec_publications', null), ('spec_releases', null), ('spec_security_contacts', null), ('spec_templates', null), ('spec_terms', null), ('spec_test_account_approvals', null),
    ('spec_test_account_secrets', null), ('spec_workflow_runs', null), ('test_agent_runs', null), ('test_bug_cases', null), ('test_bug_events', null),
    ('test_bug_work_items', null), ('test_bugs', null), ('test_counters', null), ('test_execution_events', null), ('test_runs', null), ('tracker_links', null),
    ('tracker_projects', null), ('uncovered_code', null), ('urgent_fixes', null), ('work_item_runs', null)
  ) v(name, shown) loop
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open())%s or project_id <> all ((select array(select public.area_projects()))::uuid[])%s)',
      r.name,
      (select case when a.attnotnull then '' else ' or project_id is null' end from pg_attribute a where a.attrelid = r.name::regclass and a.attname = 'project_id'),
      case when r.shown is null then '' else ' or ' || r.shown end);
  end loop;

  -- What hangs on a row of those tables is shown with it.
  for r in select * from (values
    ('spec_comments', 'spec_comment_threads', 'thread_id'),
    ('spec_comment_reads', 'spec_comment_threads', 'thread_id'),
    ('spec_document_updates', 'spec_documents', 'document_id'),
    ('spec_document_snapshots', 'spec_documents', 'document_id'),
    ('spec_doc_clients', 'spec_documents', 'document_id'),
    ('spec_collab_tickets', 'spec_documents', 'document_id'),
    ('spec_document_link_checks', 'spec_documents', 'document_id'),
    ('spec_document_link_repository_checks', 'spec_documents', 'document_id'),
    ('spec_sync_states', 'spec_documents', 'document_id'),
    ('design_standard_results', 'spec_documents', 'document_id'),
    ('automation_debounce', 'spec_documents', 'document_id'),
    ('org_guest_reads', 'spec_documents', 'document_id'),
    ('spec_release_approvals', 'spec_releases', 'release_id'),
    ('spec_release_documents', 'spec_releases', 'release_id'),
    ('spec_release_records', 'spec_releases', 'release_id'),
    ('spec_release_repositories', 'spec_releases', 'release_id'),
    ('spec_impact_approvals', 'spec_impact_reports', 'report_id'),
    ('spec_impact_repositories', 'spec_impact_reports', 'report_id'),
    ('parity_run_rows', 'parity_runs', 'run_id'),
    ('parity_run_sums', 'parity_runs', 'run_id'),
    ('recovery_documents', 'recovery_runs', 'run_id'),
    ('work_item_label_links', 'work_items', 'item_id'),
    ('work_item_status_proposals', 'agent_jobs', 'job_id'),
    ('theme_proposals', 'agent_jobs', 'job_id'),
    ('test_case_labels', 'test_cases', 'case_id'),
    ('automation_case_debounce', 'test_cases', 'case_id'),
    ('knowledge_versions', 'knowledge_files', 'file_id'),
    ('knowledge_version_texts', 'knowledge_files', 'file_id'),
    ('knowledge_parts', 'knowledge_files', 'file_id'),
    ('knowledge_pages', 'knowledge_files', 'file_id'),
    ('knowledge_passages', 'knowledge_files', 'file_id'),
    ('knowledge_chapters', 'knowledge_files', 'file_id'),
    ('knowledge_fingerprints', 'knowledge_files', 'file_id'),
    ('knowledge_picture_descriptions', 'knowledge_files', 'file_id'),
    ('knowledge_similar_files', 'knowledge_files', 'file_id'),
    ('knowledge_reads', 'knowledge_files', 'file_id'),
    ('design_standards', 'knowledge_files', 'file_id'),
    ('design_standard_rules', 'design_standards', 'standard_id'),
    ('knowledge_chunk_vectors', 'knowledge_chunks', 'chunk_id'),
    ('knowledge_source_folders', 'knowledge_sources', 'source_id'),
    ('knowledge_source_nodes', 'knowledge_sources', 'source_id'),
    ('knowledge_principals', 'knowledge_sources', 'source_id'),
    ('knowledge_reader_lists', 'knowledge_sources', 'source_id'),
    ('knowledge_principal_members', 'knowledge_principals', 'group_id'),
    ('knowledge_list_readers', 'knowledge_reader_lists', 'list_id'),
    ('knowledge_sync_items', 'knowledge_sources', 'source_id'),
    ('knowledge_sync_runs', 'knowledge_sources', 'source_id'),
    ('spec_agent_chat_messages', 'spec_agent_chats', 'chat_id'),
    ('spec_agent_chat_attachments', 'spec_agent_chats', 'chat_id'),
    ('automation_runs', 'automations', 'automation_id'),
    ('automation_pending_calls', 'automation_runs', 'run_id'),
    ('code_import_comparisons', 'code_imports', 'import_id'),
    ('code_import_files', 'code_imports', 'import_id'),
    ('code_import_objects', 'code_imports', 'import_id'),
    ('code_import_versions', 'code_imports', 'import_id'),
    ('config_table_versions', 'config_tables', 'table_id'),
    ('config_table_rows', 'config_tables', 'table_id'),
    ('cutover_entries', 'cutover_runs', 'run_id'),
    ('demand_list_members', 'demand_lists', 'list_id'),
    ('demand_sections', 'demand_lists', 'list_id'),
    ('demands', 'demand_lists', 'list_id'),
    ('feature_look_pairs', 'feature_looks', 'look_id'),
    ('feature_comparison_rows', 'feature_comparisons', 'comparison_id'),
    ('feature_comparison_cells', 'feature_comparisons', 'comparison_id'),
    ('feedback_attachments', 'feedback_items', 'item_id'),
    ('feedback_theme_labels', 'feedback_themes', 'theme_id'),
    ('figma_frame_versions', 'figma_frames', 'frame_id'),
    ('requirement_needs', 'requirement_scope', 'requirement_id'),
    ('restricted_finding_people', 'restricted_findings', 'finding_id'),
    ('tracker_comments', 'tracker_projects', 'tracker_id'),
    ('tracker_files', 'tracker_projects', 'tracker_id'),
    ('tracker_hints', 'tracker_projects', 'tracker_id'),
    ('tracker_items', 'tracker_projects', 'tracker_id'),
    ('tracker_mappings', 'tracker_projects', 'tracker_id'),
    ('tracker_runs', 'tracker_projects', 'tracker_id'),
    ('tracker_sync', 'tracker_projects', 'tracker_id')
  ) v(name, parent, link) loop
    execute format('create policy area_limit on %I as restrictive for select to nexgile_app using ((select public.area_open())%s or exists (select 1 from public.%I parent where parent.org_id = %I.org_id and parent.id = %I.%I))',
      r.name,
      (select case when a.attnotnull then '' else format(' or %I is null', r.link) end from pg_attribute a where a.attrelid = r.name::regclass and a.attname = r.link),
      r.parent, r.name, r.name, r.link);
  end loop;
end $$;

-- both ends of these are shown, or neither
create policy area_limit on test_case_criteria as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.test_cases c where c.org_id = test_case_criteria.org_id and c.id = test_case_criteria.case_id) and exists (select 1 from public.specs s where s.org_id = test_case_criteria.org_id and s.id = test_case_criteria.spec_id)));
create policy area_limit on test_case_work_items as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.test_cases c where c.org_id = test_case_work_items.org_id and c.id = test_case_work_items.case_id) and exists (select 1 from public.work_items w where w.org_id = test_case_work_items.org_id and w.id = test_case_work_items.work_item_id)));
create policy area_limit on spec_overlaps as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.specs a where a.org_id = spec_overlaps.org_id and a.id = spec_overlaps.spec_a) and exists (select 1 from public.specs b where b.org_id = spec_overlaps.org_id and b.id = spec_overlaps.spec_b)));
create policy area_limit on feature_pair_refusals as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.spec_documents a where a.org_id = feature_pair_refusals.org_id and a.id = feature_pair_refusals.feature_a) and exists (select 1 from public.spec_documents b where b.org_id = feature_pair_refusals.org_id and b.id = feature_pair_refusals.feature_b)));
create policy area_limit on feature_looks as restrictive for select to nexgile_app using ((select public.area_open())
  or not (array_remove(array[project_a, project_b, project_c], null) && (select array(select public.area_projects()))::uuid[]));
-- a comparison quotes each of its features, so one that is not shown takes the whole of it away
create policy area_limit on feature_comparisons as restrictive for select to nexgile_app using ((select public.area_open())
  or not exists (select 1 from public.feature_comparison_features f where f.org_id = feature_comparisons.org_id and f.comparison_id = feature_comparisons.id
    and not exists (select 1 from public.spec_documents d where d.org_id = f.org_id and d.id = f.document_id)));
create policy area_limit on knowledge_links as restrictive for select to nexgile_app using ((select public.area_open())
  or (exists (select 1 from public.knowledge_files f where f.org_id = knowledge_links.org_id and f.id = knowledge_links.file_id)
    and case target_type when 'document' then exists (select 1 from public.spec_documents d where d.org_id = knowledge_links.org_id and d.id = knowledge_links.target_id)
      else exists (select 1 from public.work_items w where w.org_id = knowledge_links.org_id and w.id = knowledge_links.target_id) end));
create policy area_limit on published_pages as restrictive for select to nexgile_app using ((select public.area_open())
  or exists (select 1 from public.specs s where s.org_id = published_pages.org_id and s.id = published_pages.spec_id));
create policy area_limit on programme_releases as restrictive for select to nexgile_app using ((select public.area_open()) or programme_id <> all ((select array(select public.area_projects()))::uuid[]));
create policy area_limit on programme_weeks as restrictive for select to nexgile_app using ((select public.area_open()) or programme_id <> all ((select array(select public.area_projects()))::uuid[]));
