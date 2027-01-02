/**
 * The migration runner against PostgreSQL 16: from zero, idempotent, checksum guard, two processes at once,
 * a file failing part-way, the 5 s lock timeout and 15 min statement timeout, `status`, and the `verify` lint on bad test migrations.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { sqlState } from '../src/errors.ts'
import { namesOf, untilThrough, watchWaiting } from '../src/in-the-way.ts'
import { BACKUP_READ_POLICY_SQL, MIGRATION_STATEMENT_TIMEOUT, PLATFORM_ROLES_POLICY_SQL, readMigrationFiles, runMigrations, SUPERSEDED_SHA256, type MigrationEvent } from '../src/migrate.ts'
import { dropDatabase } from '../src/testing.ts'
import { withCredentials } from '../src/url.ts'
import { ADMIN_URL, databaseUrl, emptyDatabase, migrateCli, migrationsWith, testDb } from './helpers.ts'

const cleanups: Array<() => Promise<void> | void> = []
afterAll(async () => {
  for (const c of cleanups.reverse()) await c()
}, 60_000)

const fileCount = readMigrationFiles().length
/** Numbers for the extra files the tests add after the real migrations (the next one, and one that leaves a gap). */
const NEXT = String(fileCount + 1).padStart(4, '0')
const GAP = String(fileCount + 2).padStart(4, '0')

/** Every stdout line parsed as JSON (fails the test on a line that is not), but for the ones about pgvector. */
function jsonLines(stdout: string): Array<Record<string, unknown>> {
  return stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => !String(l.event).startsWith('vector_'))
}

/** What the runner printed about the migrations. Whether it also has a line about pgvector depends on the server (vector.integration.ts). */
function migrationLines(stdout: string): string {
  return stdout.trim().split('\n').filter((l) => !/^(created the extension vector |note: search by meaning )/.test(l)).join('\n')
}

// Most of these apply every migration to an empty database, at up to 25 ms each: more than Bun's 5 seconds by now
setDefaultTimeout(60_000)

describe('bun run db:migrate', () => {
  test('applies every migration on an empty database, in 25 ms each on average, then applies nothing', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const first = await migrateCli(['up'], e.url)
    expect(first.stderr).toBe('')
    expect(first.code).toBe(0)
    expect(first.stdout).toMatch(/^applied 0001_base\.sql in \d+ ms$/m)
    console.log(`[migrate] migration from zero: ${Math.round(first.ms)} ms for the whole command (${first.stdout.trim().split('\n')[0]})`)
    // the list only gets longer: 304 migrations take 4.4 to 5.5 s, about 15 ms each and half a second for the command itself
    const applied = first.stdout.match(/^applied /gm)!.length
    expect(first.ms).toBeLessThan(applied * 25)

    const tables = await e.admin`select tablename from pg_tables where schemaname = 'public' order by tablename`
    expect(tables.map((r: { tablename: string }) => r.tablename)).toEqual([
      'abuse_signals',
      'activity_events',
      'advisories',
      'advisory_ranges',
      'advisory_reads',
      'agent_commits',
      'agent_jobs',
      'ai_target_cases',
      'ai_test_results',
      'ai_test_set_cases',
      'ai_test_set_versions',
      'ai_test_sets',
      'api_token_numbers',
      'api_token_workspaces',
      'api_tokens',
      'approval_policy_templates',
      'approval_signatures',
      'approval_signing_requests',
      'attack_test_agreements',
      'attack_test_findings',
      'attack_test_requests',
      'attack_test_targets',
      'attack_tests',
      'audit_anchors',
      'audit_chain_heads',
      'audit_counted',
      'audit_day_actors',
      'audit_day_counts',
      'audit_events',
      'audit_export_locks',
      'audit_looks_seen',
      'audit_month_actors',
      'audit_names',
      'audit_person_countries',
      'audit_person_quarters',
      'audit_proofs',
      'audit_readers',
      'automation_case_debounce',
      'automation_chances',
      'automation_debounce',
      'automation_note_changes',
      'automation_note_versions',
      'automation_notes',
      'automation_offer_views',
      'automation_offers',
      'automation_pending_calls',
      'automation_runs',
      'automations',
      'benefit_days',
      'benefit_orgs',
      'benefit_people',
      'benefit_repositories',
      'benefit_requests',
      'benefit_sums',
      'benefit_threads',
      'beta_allowlist',
      'billing_customers',
      'billing_subscriptions',
      'billing_usage_reports',
      'billing_webhook_events',
      'browser_production_places',
      'browser_sign_in_offers',
      'browser_sign_in_uses',
      'browser_sign_ins',
      'change_request_decisions',
      'change_requests',
      'chat_moves',
      'cloud_sign_in_places',
      'cloud_sign_in_uses',
      'cloud_sign_ins',
      'code_import_comparisons',
      'code_import_files',
      'code_import_objects',
      'code_import_segments',
      'code_import_versions',
      'code_imports',
      'code_index_copies',
      'code_search_parts',
      'code_search_settings',
      'code_searches',
      'code_sort_files',
      'code_sort_jobs',
      'code_sort_pieces',
      'code_sort_repositories',
      'code_sorts',
      'comment_command_repositories',
      'comment_commands',
      'commit_signing_keys',
      'company_draft_entries',
      'company_draft_papers',
      'company_draft_questions',
      'company_draft_runs',
      'company_draft_sources',
      'company_draft_work',
      'company_map_asked',
      'company_map_decisions',
      'company_map_entries',
      'company_map_gates',
      'company_map_home_files',
      'company_map_homes',
      'company_map_key_counts',
      'company_map_looks',
      'company_map_measured',
      'company_map_measures',
      'company_map_models',
      'company_map_notes',
      'company_map_number_goals',
      'company_map_number_hears',
      'company_map_number_looks',
      'company_map_number_watches',
      'company_map_papers',
      'company_map_places',
      'company_map_questions',
      'company_map_table_prints',
      'company_map_texts',
      'company_map_uses',
      'company_map_versions',
      'company_map_watched',
      'company_map_word_choices',
      'company_maps',
      'company_match_answers',
      'company_match_keeps',
      'company_match_pairs',
      'company_match_runs',
      'company_source_keys',
      'company_source_people',
      'company_source_secrets',
      'company_source_ways',
      'company_sources',
      'company_sources_apart',
      'company_wrong_answers',
      'company_wrong_said',
      'computer_rules',
      'computers',
      'config_table_rows',
      'config_table_versions',
      'config_tables',
      'connected_system_people',
      'connected_system_sign_ins',
      'connection_proofs',
      'connection_refusals',
      'connection_tries',
      'connection_try_steps',
      'contract_scope_marks',
      'control_follows',
      'control_proofs',
      'control_states',
      'cowork_callback_hosts',
      'cowork_chat_accounts',
      'cowork_chat_conversations',
      'cowork_chat_events',
      'cowork_chat_homes',
      'cowork_chat_installs',
      'cowork_chat_messages',
      'cowork_chat_programs',
      'cowork_chat_rooms',
      'cowork_closed_doors',
      'cowork_repository_looks',
      'cowork_task_checks',
      'cowork_task_messages',
      'cowork_task_queues',
      'cowork_task_starts',
      'cowork_tasks',
      'cowork_thread_callbacks',
      'cowork_thread_calls',
      'cowork_thread_changes',
      'cowork_thread_files',
      'cowork_thread_messages',
      'cowork_threads',
      'cutover_entries',
      'cutover_plans',
      'cutover_runs',
      'cutover_steps',
      'data_connection_people',
      'data_connections',
      'data_exports',
      'data_notes',
      'data_page_changes_read',
      'data_pages',
      'data_people',
      'data_person_accounts',
      'data_person_tries',
      'data_questions',
      'data_questions_across',
      'data_schedule_runs',
      'data_schedules',
      'data_source_load',
      'data_tables',
      'data_turns',
      'deletion_requests',
      'demand_answers',
      'demand_list_members',
      'demand_list_projects',
      'demand_lists',
      'demand_requirements',
      'demand_sections',
      'demands',
      'depth_check_requirements',
      'depth_checks',
      'design_standard_checks',
      'design_standard_exceptions',
      'design_standard_results',
      'design_standard_rules',
      'design_standard_settings',
      'design_standards',
      'document_mark_removals',
      'document_restricted_sources',
      'document_summaries',
      'drift_checks',
      'drift_difference_asks',
      'drift_difference_findings',
      'drift_difference_places',
      'drift_differences',
      'email_outbox',
      'email_sign_in_codes',
      'email_suppressions',
      'ended_api_tokens',
      'environment_build_log',
      'environment_builds',
      'environment_proposals',
      'environment_repositories',
      'environments',
      'expert_interviews',
      'expert_questions',
      'expert_statements',
      'feature_code_commits',
      'feature_comparison_cells',
      'feature_comparison_features',
      'feature_comparison_rows',
      'feature_comparisons',
      'feature_flag_changes',
      'feature_flags',
      'feature_join_rows',
      'feature_joins',
      'feature_look_pairs',
      'feature_looks',
      'feature_map_places',
      'feature_pair_refusals',
      'feature_place_changes',
      'feature_place_states',
      'feature_recheck_items',
      'feature_rechecks',
      'feature_retirement_work',
      'feature_retirements',
      'feature_rule_prefixes',
      'feature_rules',
      'feature_vectors',
      'feedback_alarm_addresses',
      'feedback_alarms',
      'feedback_attachments',
      'feedback_counters',
      'feedback_forms',
      'feedback_items',
      'feedback_links',
      'feedback_mail_addresses',
      'feedback_quotes',
      'feedback_replies',
      'feedback_senders',
      'feedback_tests',
      'feedback_theme_answers',
      'feedback_theme_cases',
      'feedback_theme_decisions',
      'feedback_theme_labels',
      'feedback_theme_lives',
      'feedback_theme_verdicts',
      'feedback_themes',
      'feedback_told',
      'feedback_told_items',
      'figma_files',
      'figma_frame_versions',
      'figma_frames',
      'file_transfers',
      'first_owner_links',
      'fork_comparison_items',
      'fork_comparisons',
      'gateway_connections',
      'git_install_attempts',
      'git_installations',
      'git_person_apps',
      'git_token_credentials',
      'goal_changes',
      'guest_invitations',
      'handover_things',
      'hosted_code_files',
      'hosted_code_indexes',
      'idempotency_keys',
      'identity_keys',
      'identity_names',
      'incident_agents',
      'incident_alarms',
      'incident_events',
      'incident_messages',
      'incidents',
      'invitations',
      'jobs',
      'join_requests',
      'knowledge_chapters',
      'knowledge_chunk_vectors',
      'knowledge_chunks',
      'knowledge_connection_tools',
      'knowledge_connections',
      'knowledge_deletions',
      'knowledge_files',
      'knowledge_fingerprints',
      'knowledge_folders',
      'knowledge_label_settings',
      'knowledge_labels',
      'knowledge_links',
      'knowledge_list_readers',
      'knowledge_mail_addresses',
      'knowledge_mails',
      'knowledge_meetings',
      'knowledge_never_copied',
      'knowledge_pages',
      'knowledge_parts',
      'knowledge_passages',
      'knowledge_picture_descriptions',
      'knowledge_principal_members',
      'knowledge_principals',
      'knowledge_reader_lists',
      'knowledge_reads',
      'knowledge_recording_parts',
      'knowledge_recordings',
      'knowledge_removal_places',
      'knowledge_removals',
      'knowledge_similar_files',
      'knowledge_source_asks',
      'knowledge_source_folders',
      'knowledge_source_nodes',
      'knowledge_source_projects',
      'knowledge_sources',
      'knowledge_sync_items',
      'knowledge_sync_runs',
      'knowledge_threads',
      'knowledge_version_texts',
      'knowledge_versions',
      'legal_acceptances',
      'library_settings',
      'library_skill_installs',
      'library_skill_versions',
      'library_skills',
      'lost_program_notes',
      'lost_program_screens',
      'lost_program_sessions',
      'lost_program_tries',
      'lost_programs',
      'measurement_imports',
      'measurement_series',
      'meeting_arrivals',
      'meeting_choices',
      'memberships',
      'message_rule_days',
      'message_rule_hits',
      'notification_preferences',
      'notification_rules',
      'notifications',
      'oauth_clients',
      'oauth_codes',
      'oauth_device_codes',
      'oauth_grants',
      'oauth_requests',
      'oauth_tokens',
      'object_seals',
      'objects',
      'old_spec_decisions',
      'old_spec_files',
      'old_spec_findings',
      'old_spec_plans',
      'old_spec_rules',
      'old_system_publication_files',
      'old_system_publications',
      'old_system_repositories',
      'old_systems',
      'open_point_code',
      'open_point_events',
      'open_point_links',
      'open_point_sides',
      'open_points',
      'org_address_lists',
      'org_address_ranges',
      'org_address_refusals',
      'org_address_ways_back',
      'org_agent_limits',
      'org_ai_connection_workspaces',
      'org_ai_connections',
      'org_ai_policies',
      'org_ai_settings',
      'org_containers',
      'org_customer_keys',
      'org_directory_groups',
      'org_directory_members',
      'org_directory_people',
      'org_domains',
      'org_git_settings',
      'org_group_members',
      'org_groups',
      'org_guest_grants',
      'org_guest_reads',
      'org_guest_settings',
      'org_guests',
      'org_identity_providers',
      'org_keys',
      'org_message_rules',
      'org_message_rules_for_all',
      'org_outgoing',
      'org_phone_licences',
      'org_plans',
      'org_plugin_marketplaces',
      'org_plugin_rules',
      'org_plugin_troubles',
      'org_plugin_versions',
      'org_plugins',
      'org_role_grants',
      'org_roles',
      'org_rule_set_places',
      'org_rule_sets',
      'org_slugs',
      'org_studio_parts',
      'org_unit_people',
      'org_unit_rules',
      'org_units',
      'org_update_looks',
      'org_wiki_settings',
      'org_word_templates',
      'organization_topics',
      'organizations',
      'outside_action_accounts',
      'outside_action_kinds',
      'outside_action_lists',
      'outside_actions',
      'own_machine_certificates',
      'own_machine_keys',
      'own_machine_leftovers',
      'own_machine_people',
      'own_machine_pool_people',
      'own_machine_pool_repositories',
      'own_machine_pools',
      'own_machines',
      'page_sends',
      'page_take_pages',
      'page_takes',
      'parity_closing_checks',
      'parity_closing_dates',
      'parity_closing_points',
      'parity_closings',
      'parity_events',
      'parity_items',
      'parity_plans',
      'parity_proposals',
      'parity_records',
      'parity_run_groups',
      'parity_run_rows',
      'parity_run_rules',
      'parity_run_sums',
      'parity_runs',
      'parity_steps',
      'parity_targets',
      'past_work',
      'past_work_items',
      'past_work_jobs',
      'past_work_phases',
      'past_work_repositories',
      'past_work_sources',
      'person_deputies',
      'person_git_accounts',
      'person_git_sign_ins',
      'person_source_places',
      'person_source_sign_ins',
      'person_source_tries',
      'person_sources',
      'personal_secret_places',
      'personal_secret_rules',
      'personal_secrets',
      'plan_ticket_runs',
      'plan_tickets',
      'plans',
      'platform_settings',
      'preview_guest_passes',
      'preview_passes',
      'preview_people',
      'preview_rules',
      'previews',
      'product_merge_features',
      'product_merge_rows',
      'product_merge_sides',
      'product_merges',
      'program_given_files',
      'programme_projects',
      'programme_release_projects',
      'programme_releases',
      'programme_weeks',
      'project_connected_systems',
      'project_forks',
      'project_goals',
      'project_places',
      'project_requests',
      'project_topic_checks',
      'project_topics',
      'public_code_checks',
      'public_code_settings',
      'publication_people',
      'publication_rows',
      'publication_rules',
      'publication_versions',
      'publication_visitors',
      'publications',
      'publish_projects',
      'publish_targets',
      'published_page_edits',
      'published_pages',
      'pull_request_drafts',
      'pull_request_explanations',
      'pull_request_own_reviews',
      'pull_request_pages',
      'pull_request_questions',
      'pull_request_read_files',
      'pull_request_repairs',
      'pull_request_repositories',
      'pull_request_review_findings',
      'pull_request_reviews',
      'pull_requests',
      'push_deliveries',
      'push_devices',
      'push_keys',
      'push_messages',
      'push_settings',
      'quality_entries',
      'question_asks',
      'question_outcomes',
      'question_set_people',
      'question_set_questions',
      'question_sets',
      'quota_notices',
      'rate_limit_windows',
      'recovery_areas',
      'recovery_documents',
      'recovery_features',
      'recovery_jobs',
      'recovery_orders',
      'recovery_promises',
      'recovery_readings',
      'recovery_reads',
      'recovery_report_lines',
      'recovery_runs',
      'recovery_tree_changes',
      'relay_nonces',
      'relay_orders',
      'relay_parts',
      'relay_system_openings',
      'relay_system_uses',
      'relay_systems',
      'relay_tunnel_parts',
      'relay_tunnels',
      'relays',
      'release_branches',
      'release_fixes',
      'repositories',
      'repository_creations',
      'repository_rights',
      'repository_rights_looks',
      'repository_templates',
      'repository_trees',
      'repository_wiki_pages',
      'repository_wiki_runs',
      'repository_wiki_sections',
      'repository_wikis',
      'requirement_case_lists',
      'requirement_case_states',
      'requirement_goals',
      'requirement_needs',
      'requirement_scope',
      'requirement_source_code',
      'requirement_source_config_rows',
      'requirement_source_files',
      'requirement_source_frames',
      'requirement_source_measurements',
      'requirement_source_shared',
      'requirement_sources',
      'restricted_finding_people',
      'restricted_findings',
      'review_approval_rules',
      'review_approvals',
      'review_kinds',
      'review_repositories',
      'review_rules',
      'review_workspaces',
      'role_requests',
      'rule_check_answers',
      'rule_checks',
      'rule_reason_checks',
      'rule_reason_jobs',
      'rule_reason_pairs',
      'rule_reason_repositories',
      'rule_reason_rules',
      'rule_sample_file_rows',
      'rule_sample_files',
      'rule_sample_grades',
      'rule_sample_layers',
      'rule_sample_people',
      'rule_sample_rules',
      'rule_samples',
      'rule_sightings',
      'rule_verdict_jobs',
      'rule_verdicts',
      'rule_wishes',
      'runner_capacity',
      'runner_credentials',
      'runner_deliveries',
      'runner_events',
      'runner_heartbeats',
      'runner_instances',
      'runner_watches',
      'schema_migrations',
      'scope_plans',
      'secrets',
      'security_batch_pieces',
      'security_batches',
      'security_finding_events',
      'security_finding_places',
      'security_findings',
      'security_package_files',
      'security_package_notices',
      'security_package_places',
      'security_packages',
      'security_repair_findings',
      'security_repairs',
      'security_settings',
      'security_source_entries',
      'security_source_pages',
      'security_source_projects',
      'security_sources',
      'security_takes',
      'settings_marks',
      'setup_handovers',
      'several_answers',
      'shared_chat_entries',
      'shared_chat_files',
      'shared_chat_people',
      'shared_chat_reads',
      'shared_chat_rules',
      'shared_chat_words',
      'shared_chats',
      'shared_requirement_versions',
      'shared_requirements',
      'sign_in_attempts',
      'signing_keys',
      'skill_learning_runs',
      'skill_proposal_recommendations',
      'skill_proposals',
      'source_questions',
      'source_sign_ins',
      'spec_activity',
      'spec_agent_chat_attachments',
      'spec_agent_chat_helpers',
      'spec_agent_chat_messages',
      'spec_agent_chat_steps',
      'spec_agent_chats',
      'spec_alert_answers',
      'spec_api_callers',
      'spec_api_change_plans',
      'spec_api_log_callers',
      'spec_api_logs',
      'spec_api_look_repositories',
      'spec_api_looks',
      'spec_apis',
      'spec_attachments',
      'spec_code_owner_files',
      'spec_code_owner_people',
      'spec_collab_tickets',
      'spec_comment_reads',
      'spec_comment_threads',
      'spec_comments',
      'spec_decision_undos',
      'spec_design_categories',
      'spec_design_components',
      'spec_design_files',
      'spec_design_updates',
      'spec_doc_clients',
      'spec_document_files',
      'spec_document_link_checks',
      'spec_document_link_repository_checks',
      'spec_document_links',
      'spec_document_mentions',
      'spec_document_shares',
      'spec_document_snapshots',
      'spec_document_updates',
      'spec_document_versions',
      'spec_documents',
      'spec_drawing_comments',
      'spec_drawing_versions',
      'spec_drawings',
      'spec_exports',
      'spec_feature_links',
      'spec_folder_items',
      'spec_folders',
      'spec_github_deliveries',
      'spec_held_texts',
      'spec_impact_approvals',
      'spec_impact_marks',
      'spec_impact_reports',
      'spec_impact_repositories',
      'spec_imports',
      'spec_map_reads',
      'spec_meeting_points',
      'spec_meeting_questions',
      'spec_meeting_readings',
      'spec_migration_rehearsals',
      'spec_overlaps',
      'spec_past_versions',
      'spec_phase_approvals',
      'spec_phase_reopens',
      'spec_project_area_features',
      'spec_project_area_members',
      'spec_project_copies',
      'spec_project_members',
      'spec_project_phases',
      'spec_project_repositories',
      'spec_project_variants',
      'spec_projects',
      'spec_publications',
      'spec_put_offs',
      'spec_release_approvals',
      'spec_release_documents',
      'spec_release_records',
      'spec_release_repositories',
      'spec_releases',
      'spec_review_passes',
      'spec_review_questions',
      'spec_review_requests',
      'spec_review_walks',
      'spec_rule_changes',
      'spec_rule_holds',
      'spec_saved_views',
      'spec_search_chunks',
      'spec_security_contacts',
      'spec_skill_uses',
      'spec_suggestions',
      'spec_sync_states',
      'spec_templates',
      'spec_terms',
      'spec_test_account_approvals',
      'spec_test_account_secrets',
      'spec_work_item_shared_chats',
      'spec_work_item_statuses',
      'spec_workflow_runs',
      'specs',
      'spend_buckets',
      'spend_budgets',
      'spend_entries',
      'spend_group_budgets',
      'spend_group_choices',
      'spend_group_notices',
      'spend_groups',
      'spend_notices',
      'spend_orgs',
      'spend_places',
      'spend_purses',
      'spend_requests',
      'sso_break_glass_uses',
      'sso_saml_assertions',
      'storage_usage',
      'studio_access_settings',
      'studio_agent_watches',
      'studio_answer_marks',
      'studio_branches',
      'studio_case_tests',
      'studio_chat_documents',
      'studio_chat_messages',
      'studio_chat_readings',
      'studio_chats',
      'studio_class_cases',
      'studio_class_measurements',
      'studio_content_rules',
      'studio_control_states',
      'studio_decision_table_versions',
      'studio_decision_tables',
      'studio_drafts',
      'studio_files',
      'studio_finding_chats',
      'studio_finding_choices',
      'studio_finding_days',
      'studio_finding_events',
      'studio_finding_runs',
      'studio_finding_sends',
      'studio_findings',
      'studio_git_commits',
      'studio_git_links',
      'studio_given_projects',
      'studio_given_reports',
      'studio_given_versions',
      'studio_giving',
      'studio_hosted',
      'studio_hosted_addresses',
      'studio_hosted_breaks',
      'studio_hosted_challenges',
      'studio_hosted_copies',
      'studio_hosted_days',
      'studio_hosted_domains',
      'studio_hosted_doors',
      'studio_hosted_exports',
      'studio_hosted_looks',
      'studio_hosted_messages',
      'studio_hosted_restores',
      'studio_hosted_updates',
      'studio_hosted_watch',
      'studio_hosted_windows',
      'studio_improve_decisions',
      'studio_improvements',
      'studio_judge_answers',
      'studio_judge_measurements',
      'studio_judge_severities',
      'studio_judge_tries',
      'studio_judge_versions',
      'studio_judged_runs',
      'studio_judges',
      'studio_limit_shares',
      'studio_look_costs',
      'studio_mail_design_versions',
      'studio_mail_designs',
      'studio_mail_fronts',
      'studio_map_decisions',
      'studio_map_entries',
      'studio_maps',
      'studio_model_tries',
      'studio_paper_files',
      'studio_project_locks',
      'studio_project_origins',
      'studio_project_people',
      'studio_project_ways',
      'studio_projects',
      'studio_promotion_answers',
      'studio_promotions',
      'studio_proof_days',
      'studio_registry_fields',
      'studio_registry_folders',
      'studio_registry_notes',
      'studio_registry_outside',
      'studio_registry_value_history',
      'studio_registry_values',
      'studio_registry_views',
      'studio_release_files',
      'studio_release_settings',
      'studio_releases',
      'studio_round_talks',
      'studio_rounds',
      'studio_rule_examples',
      'studio_runtime_agent_numbers',
      'studio_runtime_agents',
      'studio_runtime_areas',
      'studio_runtime_nonces',
      'studio_runtime_numbers',
      'studio_runtime_orders',
      'studio_runtime_source_areas',
      'studio_runtime_source_tables',
      'studio_runtime_sources',
      'studio_runtime_use',
      'studio_runtimes',
      'studio_signing_keys',
      'studio_skill_addresses',
      'studio_skill_follows',
      'studio_skill_sources',
      'studio_step_values',
      'studio_store_entries',
      'studio_store_versions',
      'studio_test_cases',
      'studio_test_numbers',
      'studio_test_reports',
      'studio_test_sets',
      'studio_text_files',
      'studio_text_shares',
      'studio_text_uses',
      'studio_text_versions',
      'studio_texts',
      'studio_tool_text_proposals',
      'studio_tool_text_rounds',
      'studio_trial_calls',
      'studio_trial_passes',
      'studio_trial_releases',
      'studio_trials',
      'studio_tries',
      'studio_try_days',
      'studio_try_pins',
      'studio_try_said',
      'studio_try_steps',
      'studio_unlock_asks',
      'studio_versions',
      'studio_watch_limits',
      'studio_watch_months',
      'studio_ways',
      'studio_wrong_looks',
      'subprocessor_notices',
      'subprocessor_subscribers',
      'talk_days',
      'test_agent_runs',
      'test_bug_cases',
      'test_bug_events',
      'test_bug_work_items',
      'test_bugs',
      'test_case_criteria',
      'test_case_data',
      'test_case_events',
      'test_case_import_tools',
      'test_case_item_lines',
      'test_case_labels',
      'test_case_origins',
      'test_case_rules',
      'test_case_work_items',
      'test_cases',
      'test_comments',
      'test_counters',
      'test_data_files',
      'test_data_sets',
      'test_data_tables',
      'test_execution_events',
      'test_executions',
      'test_runs',
      'theme_proposals',
      'thread_machines',
      'ticket_agent_comments',
      'ticket_agent_news',
      'ticket_agent_projects',
      'ticket_agent_runs',
      'ticket_agent_settings',
      'tracker_comments',
      'tracker_files',
      'tracker_hints',
      'tracker_items',
      'tracker_links',
      'tracker_mappings',
      'tracker_people',
      'tracker_projects',
      'tracker_runs',
      'tracker_sync',
      'tracker_writers',
      'tunnel_rules',
      'tunnel_visits',
      'uncovered_code',
      'unused_code_kept',
      'unused_code_looks',
      'urgent_fixes',
      'usage_daily',
      'usage_events',
      'usage_lists',
      'user_git_identities',
      'user_git_link_attempts',
      'user_identities',
      'user_sessions',
      'user_tours',
      'users',
      'value_change_looks',
      'value_change_places',
      'value_changes',
      'vendor_files',
      'vendor_inventories',
      'vendor_objects',
      'vendor_risks',
      'vendor_upgrade_findings',
      'vendor_upgrade_notes',
      'vendor_upgrades',
      'waitlist',
      'web_editor_profiles',
      'webhook_deliveries',
      'word_change_jobs',
      'word_change_texts',
      'word_changes',
      'work_entries',
      'work_item_comments',
      'work_item_context_links',
      'work_item_dependencies',
      'work_item_events',
      'work_item_label_links',
      'work_item_label_starts',
      'work_item_labels',
      'work_item_links',
      'work_item_requirement_words',
      'work_item_run_changes',
      'work_item_run_film_pictures',
      'work_item_run_films',
      'work_item_run_items',
      'work_item_run_steps',
      'work_item_run_tries',
      'work_item_runs',
      'work_item_status_proposals',
      'work_item_ticks',
      'work_items',
      'work_lists',
      'workspace_access',
      'workspace_access_held',
      'workspace_container_days',
      'workspace_containers',
      'workspace_copies',
      'workspace_events',
      'workspace_keys',
      'workspace_line',
      'workspace_repositories',
      'workspace_repository_allowances',
      'workspace_rules_held',
      'workspaces',
    ])
    const rows = await e.admin`select id, name, sha256, duration_ms from schema_migrations order by id`
    expect(rows).toHaveLength(fileCount)
    expect(rows[0]).toMatchObject({ id: 1, name: 'base' })
    expect(rows[0].sha256).toBe(readMigrationFiles()[0]!.sha256)

    const second = await migrateCli(['up'], e.url)
    expect(second.code).toBe(0)
    expect(migrationLines(second.stdout)).toBe('nothing to apply')
    expect((await e.admin`select count(*)::int as n from schema_migrations`) as unknown).toEqual([{ n: fileCount }])
  })

  test('an applied file that was edited stops the run with exit 2 naming the file', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const m = migrationsWith({})
    cleanups.push(m.cleanup)
    expect((await migrateCli(['up', '--dir', m.dir], e.url)).code).toBe(0)
    const path = join(m.dir, '0001_base.sql')
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n-- edited after it was applied\n`)
    const run = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(run.code).toBe(2)
    expect(run.stdout).toContain('error: 0001_base.sql was changed after it was applied')
    const status = await migrateCli(['status', '--dir', m.dir], e.url)
    expect(status.code).toBe(2)
    expect(status.stdout).toContain('applied 0001_base.sql (file changed since)')
  })

  test('two processes started at the same moment both exit 0 and apply each file once', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const [a, b] = await Promise.all([migrateCli(['up'], e.url), migrateCli(['up'], e.url)])
    expect([a.code, b.code]).toEqual([0, 0])
    const outputs = [a.stdout, b.stdout]
    expect(outputs.filter((o) => o.includes('applied 0001_base.sql')).length).toBe(1)
    expect(outputs.filter((o) => migrationLines(o) === 'nothing to apply').length).toBe(1)
    const rows = await e.admin`select id, count(*)::int as n from schema_migrations group by id order by id`
    expect(rows).toEqual(readMigrationFiles().map((f) => ({ id: f.id, n: 1 })))
  })

  test('five processes at once: still one row per file', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const runs = await Promise.all(Array.from({ length: 5 }, () => migrateCli(['up'], e.url)))
    expect(runs.map((r) => r.code)).toEqual([0, 0, 0, 0, 0])
    expect((await e.admin`select count(*)::int as n from schema_migrations`) as unknown).toEqual([{ n: fileCount }])
  })

  test('a file whose second statement fails leaves nothing behind, exits 1 naming it, and is applied once fixed', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const bad = 'create table plt02_first (id int primary key);\nselect * from plt02_no_such_table;\n'
    const m = migrationsWith({ [`${NEXT}_two_statements.sql`]: bad }, { globalTables: '| `plt02_first` | test |\n' })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(run.code).toBe(1)
    expect(run.stdout).toContain('applied 0001_base.sql')
    expect(run.stdout).toContain(`failed ${NEXT}_two_statements.sql: relation "plt02_no_such_table" does not exist (SQLSTATE 42P01)`)
    expect((await e.admin`select to_regclass('public.plt02_first') as t`) as unknown).toEqual([{ t: null }])
    expect((await e.admin`select id from schema_migrations order by id`).map((r: { id: number }) => r.id)).toEqual(Array.from({ length: fileCount }, (_, i) => i + 1))

    writeFileSync(join(m.dir, `${NEXT}_two_statements.sql`), 'create table plt02_first (id int primary key);\nselect 1;\n')
    const fixed = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(fixed.code).toBe(0)
    expect(fixed.stdout).toMatch(new RegExp(`^applied ${NEXT}_two_statements\\.sql in \\d+ ms$`, 'm'))
    expect(fixed.stdout).not.toContain('0001_base')
    expect((await e.admin`select to_regclass('public.plt02_first')::text as t`)[0].t).toBe('plt02_first')
  })

  test('a migration that cannot get its lock gives up after about 5 s, exits 1, and does not hold requests longer', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const m = migrationsWith({ [`${NEXT}_alter_orgs.sql`]: 'alter table organizations add column plt02_note text;\n' })
    cleanups.push(m.cleanup)

    // 1. Another session holds ACCESS EXCLUSIVE (the case of the acceptance criterion).
    const holder = new SQL(t.url, { max: 1 })
    const conn = await holder.reserve()
    await conn`begin`
    await conn`lock table organizations in access exclusive mode`
    const run = await migrateCli(['up', '--dir', m.dir], t.url)
    await conn`rollback`
    expect(run.code).toBe(1)
    expect(run.stdout).toContain(`failed ${NEXT}_alter_orgs.sql: canceling statement due to lock timeout (SQLSTATE 55P03)`)
    expect(run.ms).toBeGreaterThan(4800)
    expect(run.ms).toBeLessThan(9000)
    console.log(`[migrate] lock timeout run took ${Math.round(run.ms)} ms`)

    // 2. A long read holds ACCESS SHARE for 9 s. The waiting migration queues reads behind it, but only until its
    //    lock timeout: a request started 1 s after the migration finishes within about 5 s, not after 9 s.
    await conn`begin`
    await conn`select count(*) from organizations`
    const migration = migrateCli(['up', '--dir', m.dir], t.url)
    await Bun.sleep(1000)
    const started = performance.now()
    await t.db.withOrg('00000000-0000-7000-8000-0000000000aa', (tx) => tx.sql`select count(*) from organizations`)
    const heldMs = performance.now() - started
    const second = await migration
    await conn`rollback`
    conn.release()
    await holder.close()
    expect(second.code).toBe(1)
    expect(second.stdout).toContain('lock timeout')
    console.log(`[migrate] a request behind the waiting migration was held ${Math.round(heldMs)} ms`)
    expect(heldMs).toBeLessThan(5500)
    expect((await t.admin`select count(*)::int as n from schema_migrations where id = ${fileCount + 1}`) as unknown).toEqual([{ n: 0 }])

    // 3. Without the other session, the same file applies.
    const third = await migrateCli(['up', '--dir', m.dir], t.url)
    expect(third.code).toBe(0)
    expect(third.stdout).toContain(`applied ${NEXT}_alter_orgs.sql`)
  }, 120_000)

  test('with more tries, a file that other work was in the way of begins again, after a pause and as a whole; a mistake in a file is no reason for that', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const m = migrationsWith({ [`${NEXT}_both.sql`]: 'create table plt02_log (at timestamptz);\nalter table organizations add column plt02_note text;\nselect pg_sleep(0.5);\nalter table memberships add column plt02_note text;\n' })
    cleanups.push(m.cleanup)
    const events: MigrationEvent[] = []
    const up = (dir: string, tries: number) => runMigrations({ url: t.url, dir, env: 'production', tries, asideMs: 500, report: (event) => events.push(event) })
    const said = () => events.splice(0).filter(({ event }) => event.startsWith('migration_')).map(({ event, msg }) => [event, /SQLSTATE (\w+)/.exec(msg)?.[1]])

    // somebody holds the second table and wants the first one: PostgreSQL ends one of the two. The other session waits for longer, so it is the migration
    const holder = new SQL(t.url, { max: 1 })
    const conn = await holder.reserve()
    await conn`set deadlock_timeout = '10min'`
    await conn`begin`
    await conn`select count(*) from memberships`
    const run = up(m.dir, 5)
    await Bun.sleep(300)
    await conn`select count(*) from organizations`
    for (const last = Date.now() + 5_000; !events.some(({ event }) => event === 'migration_waits') && Date.now() < last;) await Bun.sleep(20)
    await conn`commit`
    expect(await run).toEqual({ code: 0, applied: [`${NEXT}_both.sql`] })
    const all = said()
    expect(all[0]).toEqual(['migration_waits', '40P01'])
    expect(all.at(-1)).toEqual(['migration_applied', undefined])
    expect((await t.admin`select count(*)::int as n from schema_migrations where id = ${fileCount + 1}`) as unknown).toEqual([{ n: 1 }])

    // a lock that does not come: as often as it may, and then it ends as before
    const locked = migrationsWith({ [`${NEXT}_both.sql`]: readFileSync(join(m.dir, `${NEXT}_both.sql`), 'utf8'), [`${String(fileCount + 2).padStart(4, '0')}_more.sql`]: 'alter table organizations add column plt02_more text;\n' })
    cleanups.push(locked.cleanup)
    await conn`begin`
    await conn`select count(*) from organizations`
    expect(await up(locked.dir, 2)).toEqual({ code: 1, applied: [] })
    expect(said()).toEqual([['migration_waits', '55P03'], ['migration_failed', '55P03']])
    await conn`rollback`
    conn.release()
    await holder.close()
    expect(await up(locked.dir, 2)).toMatchObject({ code: 0 })
    said()

    const wrong = migrationsWith({ [`${NEXT}_both.sql`]: readFileSync(join(m.dir, `${NEXT}_both.sql`), 'utf8'), [`${String(fileCount + 2).padStart(4, '0')}_more.sql`]: 'alter table organizations add column plt02_more text;\n', [`${String(fileCount + 3).padStart(4, '0')}_wrong.sql`]: 'alter table organizations add column plt02_more text;\n' })
    cleanups.push(wrong.cleanup)
    expect(await up(wrong.dir, 5)).toEqual({ code: 1, applied: [] })
    expect(said()).toEqual([['migration_failed', '42701']])
  }, 60_000)

  // A copy with pg_dump holds every table for as long as it takes, and a report the ones that it reads. Each time that the migration asks for the table, whoever
  // wants to write there stands behind it
  test('while a copy is being made, a file leaves the tables alone until it is through, and says who was in its way', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const m = migrationsWith({ [`${NEXT}_alter_orgs.sql`]: 'alter table organizations add column plt02_note text;\n' })
    cleanups.push(m.cleanup)
    const copy = new SQL(t.url, { max: 1, connection: { application_name: 'pg_dump' } })
    cleanups.push(() => copy.close())
    const conn = await copy.reserve()
    const [{ pid }] = (await conn`select pg_backend_pid() as pid`) as [{ pid: number }]
    await conn`begin`
    await conn`select count(*) from organizations`

    // the longest that somebody who wants to write there waits, while the copy goes on for 13 s
    let [isOver, longest, writes] = [false, 0, 0]
    const writer = new SQL(t.url, { max: 1 })
    cleanups.push(() => writer.close())
    const work = (async () => {
      for (; !isOver; await Bun.sleep(20), writes++) {
        const from = performance.now()
        await writer`update organizations set name = name where false`
        longest = Math.max(longest, performance.now() - from)
      }
    })()
    const events: MigrationEvent[] = []
    const through = Bun.sleep(13_000).then(() => conn`commit`)
    const result = await runMigrations({ url: t.url, dir: m.dir, env: 'production', tries: 5, report: (event) => events.push(event) })
    await through
    isOver = true
    await work
    expect(result).toEqual({ code: 0, applied: [`${NEXT}_alter_orgs.sql`] })
    const waits = events.filter(({ event }) => event === 'migration_waits')
    expect(waits.map(({ msg }) => msg)).toEqual([expect.stringMatching(new RegExp(`1 of 5\\. In its way: "pg_dump" \\(process ${pid}, login \\w+, since \\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ\\)$`))])
    expect(longest).toBeLessThan(5_500)
    // in the 8 seconds after the first try nobody stood behind it
    expect(writes).toBeGreaterThan(100)

    // somebody who stays: at most as long as it may, and in the end their name is in the last words
    const more = migrationsWith({ [`${NEXT}_alter_orgs.sql`]: 'alter table organizations add column plt02_note text;\n', [`${String(fileCount + 2).padStart(4, '0')}_more.sql`]: 'alter table organizations add column plt02_more text;\n' })
    cleanups.push(more.cleanup)
    await conn`begin`
    await conn`select count(*) from organizations`
    events.length = 0
    const began = performance.now()
    expect(await runMigrations({ url: t.url, dir: more.dir, env: 'production', tries: 2, asideMs: 1_500, report: (event) => events.push(event) })).toEqual({ code: 1, applied: [] })
    expect(performance.now() - began).toBeGreaterThan(11_000)
    expect(events.at(-1)).toMatchObject({ event: 'migration_failed', msg: expect.stringContaining(`SQLSTATE 55P03). In its way: "pg_dump" (process ${pid}, `) })
    await conn`rollback`
    conn.release()
  }, 90_000)

  test('a login that may not see the sessions of others reads the name of who is in its way, and without a name it still works', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const role = `plt02_${randomBytes(6).toString('hex')}`
    await t.admin.unsafe(`create role ${role} login password 'plt02'; grant usage on schema public to ${role}; grant select, update on organizations to ${role}`)
    cleanups.push(async () => {
      const last = new SQL(t.url, { max: 1 })
      await last.unsafe(`drop owned by ${role}; drop role ${role}`)
      await last.close()
    })
    const url = withCredentials(t.url, { user: role, password: 'plt02' })
    const holder = new SQL(t.url, { max: 1, connection: { application_name: 'night report' } })
    cleanups.push(() => holder.close())
    const held = await holder.reserve()
    await held`begin`
    await held`lock table organizations in access exclusive mode`
    const own = new SQL(url, { max: 1 })
    cleanups.push(() => own.close())
    const conn = await own.reserve()
    const [{ pid }] = (await conn`select pg_backend_pid() as pid`) as [{ pid: number }]
    const waiting = watchWaiting(url, pid)
    const nobody = watchWaiting('postgres://nobody:wrong@127.0.0.1:1/none', pid)
    await conn`begin`
    await conn`set local lock_timeout = '2500ms'`
    expect(await conn`select 1 from organizations`.then(() => null, sqlState)).toBe('55P03')
    await conn`rollback`
    const holders = waiting.who()
    expect(namesOf(holders)).toMatch(/^"night report" \(process \d+, login \w+\)$/)
    expect(nobody.who()).toEqual([])
    await Promise.all([waiting.stop(), nobody.stop()])

    // the end of the one transaction counts, and not that of the session
    const from = performance.now()
    const through = untilThrough(conn, holders, 30_000)
    await Bun.sleep(300)
    await held`commit`
    await held`begin`
    await held`select count(*) from organizations`
    await through
    expect(performance.now() - from).toBeLessThan(5_000)
    await held`rollback`
    held.release()
    conn.release()
  }, 60_000)

  // A new table that refers to `organizations` holds a lock on it, and the change after it wants a stronger one: with whoever has read a row and changes it next,
  // that is a deadlock each time, however often the file begins again. So the second try takes the lock first
  test('a file that changes a table it has already referred to gets through while ten others read and write that table all the time', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const m = migrationsWith({ [`${NEXT}_refers.sql`]: 'create table plt02_log (org_id uuid references organizations (id));\nselect pg_sleep(0.1);\nalter table organizations add column plt02_note text;\n' })
    cleanups.push(m.cleanup)
    let [isOver, done] = [false, 0]
    const others = new SQL(t.url, { max: 10 })
    const work = Array.from({ length: 10 }, async () => {
      while (!isOver) {
        await others.begin(async (tx) => {
          await tx`select count(*) from organizations`
          await tx`select pg_sleep(0.02)`
          await tx`update organizations set name = name where false`
        }).then(() => done++, () => {})
      }
    })
    const events: MigrationEvent[] = []
    await Bun.sleep(200)
    const result = await runMigrations({ url: t.url, dir: m.dir, env: 'production', tries: 5, report: (event) => events.push(event) })
    const before = done
    await Bun.sleep(200)
    isOver = true
    await Promise.all(work)
    await others.close()
    expect(result).toEqual({ code: 0, applied: [`${NEXT}_refers.sql`] })
    expect(events.filter(({ event }) => event === 'migration_waits').length).toBeLessThan(3)
    expect(done).toBeGreaterThan(before)
  }, 60_000)

  test('a database migrated by a newer release (unknown applied file) is accepted with a note', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    await t.admin`insert into schema_migrations (id, name, sha256, duration_ms) values (${fileCount + 1}, 'from_the_future', 'abc', 1)`
    const run = await migrateCli(['up'], t.url)
    expect(run.code).toBe(0)
    expect(run.stdout).toContain(`note: migration ${String(fileCount + 1).padStart(4, '0')}_from_the_future is applied but not in this release`)
  })

  test("a developer's database that ran AGT-9's first 0140 records the current copy, and 0145 rebuilds its index (#800)", async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const current = readMigrationFiles().find((f) => f.id === 140)!
    // The state such a database is in: the first 0140 recorded, its index built inside the transaction, no 0145 yet.
    await t.admin`delete from schema_migrations where id = 145`
    await t.admin.unsafe('drop index spec_agent_chat_messages_waiting_idx')
    await t.admin.unsafe(
      "create index spec_agent_chat_messages_waiting_idx on spec_agent_chat_messages (org_id, chat_id, queued_at, id) where status in ('queued', 'steering')",
    )
    await t.admin`update schema_migrations set sha256 = ${SUPERSEDED_SHA256[140]![0]!} where id = 140`
    expect((await migrateCli(['status'], t.url)).stdout).toContain('applied 0140_agent_chat_queue.sql (an earlier copy; up records the current one)')

    const run = await migrateCli(['up'], t.url)
    expect(run.stderr).toBe('')
    expect(run.code).toBe(0)
    expect(run.stdout).toContain('note: this database ran an earlier copy of 0140_agent_chat_queue.sql; recorded the current copy')
    expect(run.stdout).toMatch(/^applied 0145_agent_chat_queue_index\.sql in \d+ ms \(outside a transaction\)$/m)
    expect((await t.admin`select sha256 from schema_migrations where id = 140`) as unknown).toEqual([{ sha256: current.sha256 }])
    const [index] = await t.admin`
      select i.indisvalid as valid, pg_get_indexdef(i.indexrelid) as def from pg_index i
      where i.indexrelid = 'spec_agent_chat_messages_waiting_idx'::regclass`
    expect(index.valid).toBe(true)
    expect(index.def).toContain('(org_id, chat_id, queued_at, id) WHERE (status = ANY')

    const again = await migrateCli(['up'], t.url)
    expect(again.code).toBe(0)
    expect(migrationLines(again.stdout)).toBe('nothing to apply')
    const status = await migrateCli(['status'], t.url)
    expect(status.code).toBe(0)
    expect(status.stdout).not.toContain('earlier copy')
    expect(status.stdout).not.toContain('changed since')
  })

  test('a database that ran the first copies of 0511, 0539, 0543, 0544 and 0565 goes on, and 0568 rebuilds their indexes (#1979)', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    const again = [511, 539, 543, 544, 565]
    const files = readMigrationFiles().filter((f) => again.includes(f.id))
    // The state such a database is in: the first copies recorded, their indexes built inside the transactions, no 0568 yet.
    await t.admin`delete from schema_migrations where id = 568`
    for (const id of again) await t.admin`update schema_migrations set sha256 = ${SUPERSEDED_SHA256[id]![0]!} where id = ${id}`
    const indexes = async () => {
      const rows = await t.admin`
        select c.relname as name, c.oid::int as oid, i.indisvalid as valid, pg_get_indexdef(i.indexrelid) as def
        from pg_index i join pg_class c on c.oid = i.indexrelid
        where c.relname in ('connected_system_people_look_idx', 'studio_releases_again', 'studio_releases_open', 'studio_tries_examples',
          'studio_project_origins_given', 'org_ai_policies_without_ai') order by c.relname`
      return rows as { name: string; oid: number; valid: boolean; def: string }[]
    }
    const before = await indexes()
    expect(before).toHaveLength(6)

    const run = await migrateCli(['up'], t.url)
    expect(run.stderr).toBe('')
    expect(run.code).toBe(0)
    for (const f of files) expect(run.stdout).toContain(`note: this database ran an earlier copy of ${f.file}; recorded the current copy`)
    expect(run.stdout).toMatch(/^applied 0568_indexes_on_tables_in_use\.sql in \d+ ms \(outside a transaction\)$/m)
    expect((await t.admin`select id, sha256 from schema_migrations where id = any(${t.admin.array(again, 'int4')}) order by id`) as unknown)
      .toEqual(files.map((f) => ({ id: f.id, sha256: f.sha256 })))
    // built anew, valid, and the same as before
    const after = await indexes()
    expect(after.map(({ name, def, valid }) => ({ name, def, valid }))).toEqual(before.map(({ name, def }) => ({ name, def, valid: true })))
    for (const [n, index] of after.entries()) expect(index.oid).not.toBe(before[n]!.oid)
    expect(after.find((x) => x.name === 'studio_releases_open')!.def).toContain('CREATE UNIQUE INDEX')

    const once = await migrateCli(['up'], t.url)
    expect(once.code).toBe(0)
    expect(migrationLines(once.stdout)).toBe('nothing to apply')
  })

  test('a copy of a superseded migration that is not listed still stops the run', async () => {
    const t = await testDb({ report: false })
    cleanups.push(t.drop)
    await t.admin`update schema_migrations set sha256 = ${'0'.repeat(64)} where id = 140`
    const run = await migrateCli(['up'], t.url)
    expect(run.code).toBe(2)
    expect(run.stdout).toContain('error: 0140_agent_chat_queue.sql was changed after it was applied')
  })

  test('status lists applied and pending files', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const before = await migrateCli(['status'], e.url)
    expect(before.code).toBe(0)
    expect(before.stdout).toContain('pending 0001_base.sql')
    await migrateCli(['up'], e.url)
    const m = migrationsWith({ [`${NEXT}_next.sql`]: 'select 1;\n' })
    cleanups.push(m.cleanup)
    const after = await migrateCli(['status', '--dir', m.dir], e.url)
    expect(after.code).toBe(0)
    expect(after.stdout).toContain('applied 0001_base.sql')
    expect(after.stdout).toContain(`pending ${NEXT}_next.sql`)
  })

  test('development creates a missing database; other environments do not', async () => {
    const name = `nexgile_test_created_${Date.now().toString(36)}`
    cleanups.push(() => dropDatabase(ADMIN_URL, name))
    const prod = await migrateCli(['up'], databaseUrl(name), { NEXGILE_ENV: 'production' })
    expect(prod.code).toBe(1)
    const [line] = jsonLines(prod.stdout)
    expect(line).toMatchObject({ level: 'error', event: 'migrate_error', env: 'production' })
    expect(line!.msg).toContain(`there is no database "${name}"`)
    const dev = await migrateCli(['up'], databaseUrl(name), { NEXGILE_ENV: 'development' })
    expect(dev.code).toBe(0)
    expect(dev.stdout).toContain(`created database ${name}`)
    expect(dev.stdout).toContain('applied 0001_base.sql')
  })

  test('JSON lines with --json, and by default in staging and production; never the connection string', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const first = await migrateCli(['up', '--json'], e.url)
    expect(first.code).toBe(0)
    const applied = jsonLines(first.stdout)
    expect(applied).toHaveLength(fileCount)
    expect(applied[0]).toMatchObject({ level: 'info', service: 'nexgile-migrate', env: 'test', event: 'migration_applied', migration: '0001_base.sql' })
    expect(applied[0]!.msg).toMatch(/^applied 0001_base\.sql in \d+ ms$/)
    expect(typeof applied[0]!.duration_ms).toBe('number')
    expect(Number.isNaN(Date.parse(String(applied[0]!.time)))).toBe(false)

    for (const env of ['staging', 'production']) {
      const run = await migrateCli(['up'], e.url, { NEXGILE_ENV: env })
      expect(run.code).toBe(0)
      expect(jsonLines(run.stdout)).toEqual([expect.objectContaining({ level: 'info', env, event: 'migrations_up_to_date', msg: 'nothing to apply' })])
    }
    const text = await migrateCli(['up', '--text'], e.url, { NEXGILE_ENV: 'production' })
    expect(migrationLines(text.stdout)).toBe('nothing to apply')

    const m = migrationsWith({ [`${NEXT}_broken.sql`]: 'create table broken_one (id int);\nselect * from no_such_table;' })
    cleanups.push(m.cleanup)
    const broken = await migrateCli(['up', '--json', '--dir', m.dir], e.url)
    expect(broken.code).toBe(1)
    expect(jsonLines(broken.stdout)).toEqual([expect.objectContaining({ level: 'error', event: 'migration_failed', migration: `${NEXT}_broken.sql` })])

    const down = await migrateCli(['up', '--json'], 'postgres://nexgile:nexgile-dev@127.0.0.1:1/nexgile')
    expect(down.code).toBe(1)
    expect(jsonLines(down.stdout)).toEqual([expect.objectContaining({ level: 'error', event: 'migrate_error', msg: 'error: DATABASE_URL: cannot reach the database at 127.0.0.1:1: nobody listens there' })])
    for (const run of [first, broken, down]) expect(run.stdout + run.stderr).not.toContain('nexgile-dev')
  })

  test('errors: no DATABASE_URL, no server, bad file names', async () => {
    const none = await migrateCli(['up'], undefined)
    expect(none.code).toBe(1)
    expect(none.stderr).toContain('DATABASE_URL is not set')
    const down = await migrateCli(['up'], 'postgres://nexgile:nexgile-dev@127.0.0.1:1/nexgile')
    expect(down.code).toBe(1)
    expect(down.stdout).toContain('error: DATABASE_URL: cannot reach the database at 127.0.0.1:1: nobody listens there')
    expect(down.stdout + down.stderr).not.toContain('nexgile-dev')
    const m = migrationsWith({ [`${GAP}_gap.sql`]: 'select 1;' })
    cleanups.push(m.cleanup)
    const gap = await migrateCli(['up', '--dir', m.dir], ADMIN_URL)
    expect(gap.code).toBe(2)
    expect(gap.stdout).toContain(`migration ${NEXT} is missing`)
    const usage = await migrateCli(['sideways'], ADMIN_URL)
    expect(usage.code).toBe(2)
  })
})

describe('migrate.ts verify', () => {
  test('passes on the real migrations and leaves no scratch database', async () => {
    const run = await migrateCli(['verify'], ADMIN_URL)
    expect(run.stdout).toContain(`verify passed (${fileCount} migration${fileCount === 1 ? '' : 's'})`)
    expect(run.code).toBe(0)
    const admin = new SQL(ADMIN_URL, { max: 1 })
    const left = await admin`select datname from pg_database where datname like 'nexgile\_verify\_%'`
    await admin.close()
    expect(left).toEqual([])
  })

  const tenantTable = (name: string, rest: string) => `create table ${name} (id uuid primary key, org_id uuid not null references organizations(id));
create index ${name}_org_id_idx on ${name} (org_id);
${rest}`

  const policy = (name: string) => `alter table ${name} enable row level security;
alter table ${name} force row level security;
create policy org_isolation on ${name}
  using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
  with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);
${PLATFORM_ROLES_POLICY_SQL(name)}
${BACKUP_READ_POLICY_SQL(name)}`

  const cases: Array<[string, string, string]> = [
    ['a table with org_id and RLS enabled but not forced', tenantTable('plt02_notes', `alter table plt02_notes enable row level security;
create policy org_isolation on plt02_notes using (org_id = nullif(current_setting('app.org_id', true), '')::uuid) with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid);`), 'plt02_notes: has org_id but row-level security is not forced'],
    ['a table with org_id and no RLS at all', tenantTable('plt02_notes', ''), 'plt02_notes: has org_id but row-level security is not enabled'],
    ['a table with org_id but no org_isolation policy', tenantTable('plt02_notes', 'alter table plt02_notes enable row level security;\nalter table plt02_notes force row level security;'), 'plt02_notes: has org_id but no org_isolation policy'],
    ['a table with org_id but without the nexgile_app grants', tenantTable('plt02_notes', `${policy('plt02_notes')}\nrevoke all on plt02_notes from nexgile_app;`), 'plt02_notes: nexgile_app lacks SELECT'],
    ['a grant of UPDATE on audit_events to nexgile_app', 'grant update on audit_events to nexgile_app;', 'audit_events: nexgile_app must not have UPDATE (insert-only table)'],
    ['a grant of INSERT on audit_proofs to nexgile_app', 'grant insert on audit_proofs to nexgile_app;', 'audit_proofs: nexgile_app must not have INSERT (read-only table)'],
    ['a table without org_id that is not in GLOBAL_TABLES.md', 'create table plt02_settings (k text primary key, v text);', 'plt02_settings: has no org_id column and is not listed in GLOBAL_TABLES.md'],
    ['a table without an index starting with org_id', `create table plt02_notes (id uuid primary key, org_id uuid not null references organizations(id));\n${policy('plt02_notes')}`, 'plt02_notes: needs an index that starts with org_id'],
    ['a tenant table whose org_id may be null', `create table plt02_notes (id uuid primary key, org_id uuid references organizations(id));\ncreate index on plt02_notes (org_id);\n${policy('plt02_notes')}`, 'plt02_notes: org_id must be not null'],
    ['organizations losing its policy', 'drop policy org_isolation on organizations;', 'organizations: needs the org_isolation policy on id = app.org_id'],
    ['a table with row-level security but no platform_roles policy', tenantTable('plt02_notes', policy('plt02_notes').replace(PLATFORM_ROLES_POLICY_SQL('plt02_notes'), '')), `plt02_notes: has row-level security but no platform_roles policy; add \`${PLATFORM_ROLES_POLICY_SQL('plt02_notes')}\``],
    ['a platform_roles policy limited to SELECT', tenantTable('plt02_notes', policy('plt02_notes').replace('as permissive for all', 'as permissive for select').replace(' with check (true)', '')), `plt02_notes: the platform_roles policy must be \`${PLATFORM_ROLES_POLICY_SQL('plt02_notes')}\``],
    ['a platform_roles policy that names nexgile_app too', tenantTable('plt02_notes', policy('plt02_notes').replace('to nexgile_migrator, nexgile_system', 'to nexgile_migrator, nexgile_system, nexgile_app')), `plt02_notes: the platform_roles policy must be`],
    ['another policy that names a platform role', tenantTable('plt02_notes', `${policy('plt02_notes')}\ncreate policy system_read on plt02_notes for select to nexgile_system using (true);`), 'plt02_notes: policy system_read names nexgile_system; only platform_roles may name the platform roles'],
    ['an existing table losing its platform_roles policy', 'drop policy platform_roles on memberships;', 'memberships: has row-level security but no platform_roles policy'],
    // OPS-06 (#496): the dump role reads every row through backup_read and may write nothing (0081_backup_role.sql)
    ['a table with row-level security but no backup_read policy', tenantTable('plt02_notes', policy('plt02_notes').replace(BACKUP_READ_POLICY_SQL('plt02_notes'), '')), `plt02_notes: has row-level security but no backup_read policy, so OPS-06's dump would miss its rows; add \`${BACKUP_READ_POLICY_SQL('plt02_notes')}\``],
    ['a backup_read policy that allows writes', tenantTable('plt02_notes', policy('plt02_notes').replace(BACKUP_READ_POLICY_SQL('plt02_notes'), 'create policy backup_read on plt02_notes as permissive for all to nexgile_backup using (true) with check (true);')), `plt02_notes: the backup_read policy must be \`${BACKUP_READ_POLICY_SQL('plt02_notes')}\``],
    ['a backup_read policy limited to some rows', tenantTable('plt02_notes', policy('plt02_notes').replace(BACKUP_READ_POLICY_SQL('plt02_notes'), 'create policy backup_read on plt02_notes as permissive for select to nexgile_backup using (org_id is not null);')), 'plt02_notes: the backup_read policy must be'],
    ['another policy that names the dump role', tenantTable('plt02_notes', `${policy('plt02_notes')}\ncreate policy dump_write on plt02_notes for insert to nexgile_backup with check (true);`), 'plt02_notes: policy dump_write names nexgile_backup; only backup_read may'],
    ['a write grant to the dump role', 'grant insert on memberships to nexgile_backup;', 'memberships: nexgile_backup must only read'],
    ['a table the dump role cannot read', tenantTable('plt02_notes', `${policy('plt02_notes')}\nrevoke select on plt02_notes from nexgile_backup;`), 'plt02_notes: nexgile_backup lacks SELECT (OPS-06\'s dump would fail)'],
    ['an existing table losing its backup_read policy', 'drop policy backup_read on memberships;', 'memberships: has row-level security but no backup_read policy'],
  ]

  test.each(cases)('fails on %s', async (_label, sql, problem) => {
    const m = migrationsWith({ [`${NEXT}_bad.sql`]: sql })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['verify', '--dir', m.dir], ADMIN_URL)
    expect(run.code).toBe(1)
    expect(run.stdout).toContain(`problem: ${problem}`)
    expect(run.stdout).toMatch(/verify failed: \d+ problems?\n/)
  })

  test('passes on a correct tenant table added by a later migration', async () => {
    const m = migrationsWith({ [`${NEXT}_notes.sql`]: tenantTable('plt02_notes', policy('plt02_notes')) })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['verify', '--dir', m.dir], ADMIN_URL)
    expect(run.stdout).toContain(`verify passed (${fileCount + 1} migrations)`)
    expect(run.code).toBe(0)
  })

  test('a global table listed in GLOBAL_TABLES.md passes', async () => {
    const globals = `${readFileSync(join(import.meta.dir, '../migrations/GLOBAL_TABLES.md'), 'utf8')}| \`plt02_settings\` | test |\n`
    const m = migrationsWith({ [`${NEXT}_settings.sql`]: 'create table plt02_settings (k text primary key, v text);' }, { globalTables: globals })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['verify', '--dir', m.dir], ADMIN_URL)
    expect(run.code).toBe(0)
  })

  test('a migration that fails to apply fails verify with exit 1', async () => {
    const m = migrationsWith({ [`${NEXT}_broken.sql`]: 'select * from plt02_missing;' })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['verify', '--dir', m.dir], ADMIN_URL)
    expect(run.code).toBe(1)
    expect(run.stdout).toContain(`failed ${NEXT}_broken.sql`)
  })
})

describe('OPS-03: no-transaction files and the expand-and-contract rules', () => {
  const AFTER = String(fileCount + 2).padStart(4, '0')
  const items = `create table ops03_items (id int primary key, code text);\ninsert into ops03_items values (1, 'a'), (2, 'a');\n`
  const globals = `${readFileSync(join(import.meta.dir, '../migrations/GLOBAL_TABLES.md'), 'utf8')}| \`ops03_items\` | test |\n`
  const concurrent = '-- migrate: no-transaction\ndrop index concurrently if exists ops03_items_code_key;\ncreate unique index concurrently ops03_items_code_key on ops03_items (code);\n'

  test('a no-transaction file builds its index outside a transaction; after a failure it runs again from the top', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const m = migrationsWith({ [`${NEXT}_items.sql`]: items, [`${AFTER}_items_code.sql`]: concurrent }, { globalTables: globals })
    cleanups.push(m.cleanup)

    // Duplicate codes: the unique build fails part-way and leaves an invalid index behind, and no row.
    const failed = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(failed.code).toBe(1)
    expect(failed.stdout).toContain(`applied ${NEXT}_items.sql`)
    expect(failed.stdout).toContain(`failed ${AFTER}_items_code.sql: `)
    expect(failed.stdout).toContain('(outside a transaction: the statements before it stay applied, and the next run starts this file again from the top)')
    expect((await e.admin`select indisvalid from pg_index where indexrelid = to_regclass('ops03_items_code_key')`) as unknown).toEqual([{ indisvalid: false }])
    expect((await e.admin`select count(*)::int as n from schema_migrations where name = 'items_code'`) as unknown).toEqual([{ n: 0 }])

    await e.admin`delete from ops03_items where id = 2`
    const fixed = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(fixed.code).toBe(0)
    expect(fixed.stdout).toMatch(new RegExp(`^applied ${AFTER}_items_code\\.sql in \\d+ ms \\(outside a transaction\\)$`, 'm'))
    expect((await e.admin`select indisvalid, indisunique from pg_index where indexrelid = to_regclass('ops03_items_code_key')`) as unknown).toEqual([{ indisvalid: true, indisunique: true }])
    const again = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(again.stdout).toContain('nothing to apply')
  })

  test('a file runs with statement_timeout 15 min, so a statement stuck on a big table cannot hold the deploy for ever', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    // A no-transaction file may hold only index statements, so only the transaction case can record the setting;
    // applyWithoutTransaction sets the same constant on its connection.
    const table = "create table ops03_timeouts (kind text primary key, value text);\ninsert into ops03_timeouts select 'transaction', current_setting('statement_timeout');\n"
    const m = migrationsWith({ [`${NEXT}_timeouts.sql`]: table }, { globalTables: `${globals}| \`ops03_timeouts\` | test |\n` })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['up', '--dir', m.dir], e.url)
    expect(run.code).toBe(0)
    expect((await e.admin`select kind, value from ops03_timeouts`) as unknown).toEqual([{ kind: 'transaction', value: MIGRATION_STATEMENT_TIMEOUT }])
  })

  test('verify applies a no-transaction file in its scratch database and passes', async () => {
    const m = migrationsWith({ [`${NEXT}_items.sql`]: items.replace("(2, 'a')", "(2, 'b')"), [`${AFTER}_items_code.sql`]: concurrent }, { globalTables: globals })
    cleanups.push(m.cleanup)
    const run = await migrateCli(['verify', '--dir', m.dir], ADMIN_URL)
    // Without --base-dir every file from FIRST_CHECKED_MIGRATION on is new, the repository's own (0016 and later) too.
    expect(run.stdout).toMatch(new RegExp(`expand-and-contract rules: \\d+ new migrations checked \\((\\d{4}_[a-z0-9_]+\\.sql, )*${NEXT}_items\\.sql, ${AFTER}_items_code\\.sql\\)`))
    expect(run.stdout).toContain(`verify passed (${fileCount + 2} migrations)`)
    expect(run.code).toBe(0)
  })

  test('a DROP COLUMN on a table the base commit has fails verify, and passes with a contract line whose release is in production', async () => {
    const base = migrationsWith({ [`${NEXT}_items.sql`]: items }, { globalTables: globals })
    cleanups.push(base.cleanup)
    const drop = 'alter table ops03_items drop column code;\n'
    const m = migrationsWith({ [`${NEXT}_items.sql`]: items, [`${AFTER}_drop_code.sql`]: drop }, { globalTables: globals })
    cleanups.push(m.cleanup)
    const blocked = await migrateCli(['verify', '--dir', m.dir, '--base-dir', base.dir], ADMIN_URL)
    expect(blocked.code).toBe(1)
    expect(blocked.stdout).toContain(`expand-and-contract rules: 1 new migration checked (${AFTER}_drop_code.sql)`)
    expect(blocked.stdout).toContain(`problem: ${AFTER}_drop_code.sql:1: DROP COLUMN on ops03_items.code breaks the release that is still serving`)
    expect(blocked.stdout).toContain('verify failed: 1 problem')

    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
    writeFileSync(join(m.dir, `${AFTER}_drop_code.sql`), `-- contract: ${sha.slice(0, 10)}\n${drop}`)
    writeFileSync(join(m.dir, 'production.json'), JSON.stringify({ environment: 'production', releases: [] }))
    const waiting = await migrateCli(['verify', '--dir', m.dir, '--base-dir', base.dir, '--production-releases', join(m.dir, 'production.json')], ADMIN_URL)
    expect(waiting.code).toBe(1)
    expect(waiting.stdout).toContain(`problem: ${AFTER}_drop_code.sql: contract release ${sha.slice(0, 10)} has no successful production deployment (0 known)`)

    writeFileSync(join(m.dir, 'production.json'), JSON.stringify({ environment: 'production', releases: [sha] }))
    const allowed = await migrateCli(['verify', '--dir', m.dir, '--base-dir', base.dir, '--production-releases', join(m.dir, 'production.json')], ADMIN_URL)
    expect(allowed.stdout).toContain(`verify passed (${fileCount + 2} migrations)`)
    expect(allowed.code).toBe(0)
    // three verifies, each applying every migration in its scratch database (about 1.7 s each)
  }, 120_000)
})
