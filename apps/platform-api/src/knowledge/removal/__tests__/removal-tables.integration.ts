/**
 * SRC-19 (#922) against PostgreSQL: nothing of a removed file stays where nobody looks.
 *
 * - Every table that can hold words is in one list here: its words go with the file, are cleared, are listed in the
 *   report, or it cannot hold any. A migration that adds a table fails this test until somebody says which.
 * - A file with its words in every table of the first two kinds is removed: then no table of the database holds them, but
 *   those the report names. Its stored objects are gone, and no row points at it.
 * - Each query of the report reads every column of its tables that can hold a sentence. A new one fails here too.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { KNOWLEDGE_REMOVAL_PLACE_KINDS, type KnowledgeRemovalPlaceKind } from '@nexgile/platform-client'
import { entryDigest } from '@nexgile/agent-ontology/entry'
import { beginWrite, type CompanyEntry, countFrom, endWrite, lockMap, writeEntries } from '../../../company-map/store.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../../config.ts'
import { processExtractor } from '../../extractor.ts'
import { conversionPlaces, createIngestHandler } from '../../ingest.ts'
import { MemoryConnector } from '../../__tests__/memory-connector.ts'
import { A, clearSources, connected, connection, depsWith, files, log, MANY, now, openSyncWorld, P, project, sync, w } from '../../__tests__/sync-world.ts'
import { lockKnowledge } from '../../files.ts'
import { createLabelContentsHandler } from '../../labels/contents.ts'
import { createRemovalHandler } from '../job.ts'
import { QUALITY_TABLE, SCANS } from '../places.ts'
import { removeFile } from '../remove.ts'
import { getRemoval } from '../report.ts'

setDefaultTimeout(120_000)

beforeAll(() => openSyncWorld('kremovaltables'), 120_000)
afterAll(async () => {
  await w?.close()
})

/** The file's own rows: they are deleted with it. */
const GOES = [
  'knowledge_files',
  'knowledge_versions',
  'knowledge_version_texts',
  'knowledge_chunks',
  'knowledge_chunk_vectors',
  'knowledge_parts',
  'knowledge_pages',
  'knowledge_recordings',
  'knowledge_recording_parts',
  'knowledge_picture_descriptions',
  // what answers of the agent cite of it
  'knowledge_passages',
  // what an agent wrote of its chapters
  'knowledge_chapters',
  'knowledge_links',
  'knowledge_fingerprints',
  'knowledge_sync_items',
  // that it is a thread somebody saved from a chat: where it is there (SRC-13)
  'knowledge_threads',
  // which meeting it is, and who said that everybody in it knows (KNW-6)
  'knowledge_meetings',
  // its paragraph under a quote, before and after a change
  'requirement_source_files',
  // a file marked as Standards: its rules, and what the checks said of each
  'design_standards',
  'design_standard_rules',
  'design_standard_results',
  // which files of the vendor's notes an upgrade was compared with
  'vendor_upgrade_notes',
  // how far it was compared as an old spec, and what it says otherwise
  'old_spec_files',
  'old_spec_findings',
  'old_spec_rules',
  // its entries as change requests, with the sentence that fits a rule (SOU-5)
  'rule_wishes',
  'rule_reason_pairs',
  // what an agent found in it that a meeting decided (KNW-4)
  'spec_meeting_readings',
  'spec_meeting_points',
  // and what it left open (SOU-4)
  'spec_meeting_questions',
  // which parts of it a long recovery run read, and what it promises that no code does (SOU-1)
  'recovery_reads',
  'recovery_promises',
  // and what in it tells an agent what to do (WLK-2)
  'recovery_orders',
  // that a draft of the company map reads it (DRF-3)
  'company_draft_papers',
  'objects',
]

/** What others quote of it: the row stays, its words go. */
const CLEARED = ['requirement_sources', 'meeting_arrivals', 'open_point_sides', 'spec_past_versions', 'demand_sections', 'knowledge_source_nodes', 'vendor_upgrade_findings', 'spec_held_texts', 'company_map_papers', 'company_map_watched', 'company_draft_questions', 'company_draft_work']

/** Made from texts that the report reads: they change when a person changes those. */
const FROM_REPORTED = [
  'spec_search_chunks',
  'spec_document_snapshots',
  'spec_document_updates',
  'spec_sync_states',
  'spec_design_components',
  'spec_imports',
  // the exact words of a proposal that a person has not taken yet; they come from feedback, which the report reads
  'theme_proposals',
  // SRC-17: the title and the address of a page made from an approved spec, whose text the report reads
  'published_pages',
]

/** Names and answers that go by themselves within days (removed-files.md names them). */
const SHORT_LIVED = ['approval_signing_requests', 'idempotency_keys', 'jobs', 'notifications', 'push_messages', 'email_outbox', 'webhook_deliveries', 'runner_events', 'automation_runs', 'relay_orders', 'relay_parts', 'relay_tunnel_parts', 'studio_runtime_orders', 'studio_tries', 'studio_try_steps', 'studio_try_said', 'studio_rounds', 'studio_round_talks', 'studio_wrong_looks', 'studio_improvements', 'studio_judge_tries', 'studio_judged_runs', 'spec_decision_undos', 'feedback_tests', 'studio_finding_sends']

/** Tables that hold no sentence of a file, by what they hold instead. */
const HOLDS_NONE: Record<string, string> = {
  'who may do what, and how people sign in': `api_tokens ended_api_tokens beta_allowlist first_owner_links email_sign_in_codes email_suppressions guest_invitations invitations legal_acceptances memberships oauth_clients oauth_codes oauth_device_codes oauth_grants
    join_requests role_requests org_directory_people org_directory_groups oauth_requests oauth_tokens org_domains org_guest_grants org_guest_settings org_guests org_identity_providers setup_handovers sign_in_attempts signing_keys source_sign_ins sso_break_glass_uses sso_saml_assertions
    user_identities user_sessions users waitlist user_git_identities user_git_link_attempts spec_project_members spec_project_area_members spec_document_shares spec_collab_tickets workspace_access workspace_access_held repository_rights repository_rights_looks restricted_finding_people spec_review_requests
    spec_release_approvals person_deputies knowledge_principals knowledge_reader_lists org_groups org_roles org_customer_keys object_seals org_rule_sets org_rule_set_places identity_keys identity_names cloud_sign_ins cloud_sign_in_uses personal_secrets personal_secret_rules settings_marks workspace_rules_held org_studio_parts studio_skill_addresses studio_skill_sources studio_skill_follows org_unit_people org_unit_rules studio_project_people studio_access_settings`,
  'settings and names that people choose': `studio_ways studio_step_values meeting_choices user_tours knowledge_labels knowledge_label_settings spec_project_variants approval_policy_templates approval_signatures feature_flags feature_flag_changes library_settings notification_preferences notification_rules studio_finding_choices studio_finding_chats audit_names org_ai_connections org_ai_policies org_ai_settings org_git_settings org_plans
    org_slugs org_word_templates old_spec_plans code_sorts old_systems organizations plans platform_settings design_standard_settings feedback_forms feedback_senders feedback_alarm_addresses repository_templates spec_work_item_statuses work_item_labels spec_saved_views parity_records
    tracker_mappings tracker_people tracker_projects tracker_sync tracker_links plan_tickets plan_ticket_runs code_imports demand_lists workspaces spec_document_files old_system_publications old_system_publication_files
    spec_folders spec_folder_items spec_put_offs automation_offers automation_offer_views automation_chances spec_alert_answers document_summaries spec_review_walks spec_review_passes project_places feature_place_states project_topic_checks connection_tries connection_try_steps connection_refusals connection_proofs knowledge_connection_tools publish_targets publish_projects spec_publications spec_code_owner_people`,
  'keys and secrets, encrypted': `connected_system_people connected_system_sign_ins tracker_writers org_keys secrets workspace_keys runner_credentials git_token_credentials git_install_attempts spec_test_account_secrets spec_test_account_approvals`,
  'money, use and limits': `benefit_days benefit_orgs benefit_people benefit_repositories benefit_requests benefit_sums benefit_threads billing_customers billing_subscriptions billing_usage_reports billing_webhook_events quota_notices rate_limit_windows usage_daily usage_events spend_budgets spend_buckets spend_entries spend_group_budgets spend_group_notices spend_groups spend_notices spend_orgs spend_places spend_purses spend_requests spec_skill_uses abuse_signals subprocessor_notices`,
  'what happened, by ids and codes': `activity_events work_item_label_starts spec_agent_chat_steps audit_anchors audit_chain_heads audit_day_actors audit_day_counts audit_events audit_export_locks audit_looks_seen audit_month_actors audit_person_countries audit_person_quarters audit_proofs data_exports deletion_requests spec_activity spec_github_deliveries runner_deliveries workspace_events workspace_line
    schema_migrations design_standard_checks drift_checks drift_difference_asks drift_difference_findings spec_project_copies spec_migration_rehearsals spec_workflow_runs tracker_runs feedback_counters feedback_told test_counters spec_exports knowledge_removals knowledge_removal_places
    knowledge_never_copied feature_place_changes parity_runs parity_run_sums parity_run_rows control_states spec_impact_approvals lost_program_sessions`,
  'what a person asks for from outside of the app, with the files that they send along, and what became of it, and no knowledge file': `cowork_threads cowork_thread_messages cowork_thread_files cowork_thread_changes cowork_thread_callbacks cowork_thread_calls cowork_callback_hosts cowork_closed_doors`,
  'the machines of threads and what is kept of a workspace, by ids and states': `thread_machines workspace_copies workspace_containers`,
  'the accounts of people on a Git host, and the app with which they connect one, with their keys encrypted': `git_person_apps person_git_accounts person_git_sign_ins`,
  'which comments of pull requests were taken as commands, by the numbers that the code host gave them, without their words': `comment_commands`,
  'the keys that sign commits, with the private halves encrypted': `commit_signing_keys`,
  'the sources that people sign in to with their own account, where they are and who is signed in, with the tokens encrypted': `person_sources person_source_places person_source_sign_ins person_source_tries`,
  'the sign-ins of the browser at test environments that hold for the whole organisation, with the cookies and the test accounts encrypted, which workspace used them, and which addresses are production': `browser_sign_ins browser_sign_in_offers browser_production_places`,
  'what an installation for one organisation lets out, and which newer versions of the product it heard of': `org_outgoing org_update_looks`,
  'the addresses from which an organisation is reached, who came from another one, and the way back of an Owner': `org_address_lists org_address_ranges org_address_refusals org_address_ways_back`,
  'which plugins an organisation allows, the ones that it gives out with what they bring, and what is wrong with one in a workspace': `org_plugins org_plugin_marketplaces org_plugin_versions org_plugin_rules org_plugin_troubles`,
  'what is looked for in messages before a model gets them, and what was found, without the text; an excerpt has only signs where something was hidden, and is encrypted': `org_message_rules org_message_rules_for_all message_rule_hits`,
  'which actions in other systems an organisation allows, and the accounts of people there, with their tokens encrypted': `outside_action_kinds outside_action_accounts`,
  'the settings files and the extensions that a person has in the editor in the browser, encrypted': `web_editor_profiles`,
  'the last commits of agents, by their hashes, with whose name stands on each and what the chat was called': `agent_commits`,
  'the phones and computers that get messages, and the keys for them': `push_devices push_deliveries push_keys push_settings`,
  'code and repositories': `studio_git_commits code_sort_repositories code_sort_files code_sort_pieces code_sort_jobs rule_verdict_jobs word_change_jobs code_import_comparisons code_import_files code_import_objects code_import_versions git_installations repositories repository_trees requirement_source_code open_point_code spec_design_files spec_project_repositories
    spec_impact_repositories spec_rule_holds spec_document_link_checks spec_document_link_repository_checks spec_document_links spec_release_repositories release_branches workspace_repositories runner_heartbeats runner_instances runner_watches gateway_connections
    feature_rechecks project_forks fork_comparisons feature_code_commits feature_vectors feature_looks feature_look_pairs spec_code_owner_files pull_request_reviews pull_request_review_findings review_repositories review_rules review_kinds review_approval_rules review_approvals`,
  'which program got words of which file, by ids': `program_given_files`,
  'links between things, by ids and names': `studio_project_origins studio_given_projects feature_rule_prefixes feature_joins feature_join_rows page_takes page_sends feedback_links spec_document_mentions spec_feature_links spec_design_updates spec_overlaps test_bug_cases test_bug_work_items test_case_criteria test_case_item_lines work_item_ticks ai_target_cases rule_sightings work_item_dependencies work_item_links contract_scope_marks source_questions
    recovery_documents recovery_jobs product_merge_sides feature_comparison_cells published_page_edits`,
  'files that people attached themselves, which the report does not open': `feedback_attachments spec_attachments file_transfers library_skill_versions`,
  'frames of a design in Figma, a source of its own that is no knowledge file': `figma_files figma_frames figma_frame_versions requirement_source_frames`,
  'configuration tables that people import, a source of their own that is no knowledge file': `config_tables config_table_versions config_table_rows requirement_source_config_rows`,
  'test sets for features that use AI and the results of their runs, files that a person imports and no knowledge file': `ai_test_sets ai_test_set_cases ai_test_results`,
  'answers that a person writes or takes over to compare a judge with people, encrypted, and no knowledge file': `studio_judge_answers studio_judge_measurements`,
  'what no agent of the organisation may take in or give out: rules and lists of words that a person writes, encrypted, and no knowledge file': `studio_content_rules`,
  'how emails of the organisation look: colours, a logo and HTML that a person writes, and no knowledge file': `studio_mail_designs studio_mail_design_versions studio_mail_fronts`,
  'texts that a person keeps as examples for these rules, encrypted, and no knowledge file': `studio_rule_examples`,
  'how it stands with the controls of a standard, with the reasons of people, encrypted, and which files show it to an assessor, which are files of their own and no knowledge file': `studio_control_states studio_paper_files`,
  'cases that a person writes or takes over to set the scores of a step right, encrypted, and no knowledge file': `studio_class_cases studio_class_measurements`,
  'answers of a try of a draft that a person keeps for the next tries, encrypted, and no knowledge file': `studio_try_pins`,
  'whether an answer of a try of a draft was right, with its question and what a person wrote about it, encrypted, and no knowledge file': `studio_answer_marks`,
  'settled cases that a person takes out of a business system to test an agent with, without personal data, and no knowledge file': `studio_test_sets studio_test_cases`,
  'tests that a Runtime makes out of its own cases, with made-up data, and no knowledge file': `studio_case_tests`,
  'changes of an agent that a model writes after what went wrong in its work, and what people said to them, encrypted, and no knowledge file': `studio_improve_decisions`,
  'mistakes that come again and again in the work of an agent: a sentence of a model without personal data and the words of people, encrypted, with numbers for each day, and no knowledge file':
    `studio_findings studio_finding_runs studio_finding_events`,
  'how often the work of an agent is looked at by itself, and what that cost: no text': `studio_agent_watches`,
  'the numbers of the tests with several models, their names, and why one gave no result: no text of a case': `studio_model_tries`,
  'the pull requests of a repository as its Git host lists them, which of their files a person has read, and what a model wrote about their changes; no line of code and no knowledge file':
    `pull_request_repositories pull_requests pull_request_pages pull_request_read_files pull_request_explanations pull_request_own_reviews pull_request_drafts pull_request_questions
      pull_request_repairs`,
  'the wiki of a repository: words made from its code, and what people wrote about the code, and no knowledge file':
    `repository_wikis repository_wiki_pages repository_wiki_sections repository_wiki_runs`,
  'the versions of the company map, whose notes are those of their decisions, which are read': `company_map_versions`,
  'which entry of the company map a place of the product works with, by its id, and no knowledge file': `company_map_uses`,
  'which entries of the company map a document of Specs uses, by their ids, with the numbers of the requirements, and no knowledge file': `spec_map_reads`,
  'the databases that a chat can ask: where they are, the names of what is in them and the record of the questions, and no knowledge file':
    `data_connections data_tables data_questions data_questions_across data_turns data_source_load data_notes data_pages data_schedules data_schedule_runs data_people data_person_accounts data_person_tries`,
  'which numbers of the company map a person watches and the values that were found, and no knowledge file': `company_map_number_watches company_map_number_looks`,
  'how the goals of workstreams stand that a number of the company map measures, and no knowledge file': `company_map_number_goals`,
  'what a person asked the company map and how it was counted, and no knowledge file': `company_map_asked`,
  'what a word with several meanings in the company map means for a person, and no knowledge file': `company_map_word_choices`,
  'questions whose answer somebody knows, the answer that they wrote down, and whether it came out, and no knowledge file': `company_map_questions company_map_measures company_map_measured company_map_gates`,
  'answers about data that somebody called wrong, what they wrote of it and the change of the map that was proposed, and no knowledge file': `company_wrong_answers company_wrong_said`,
  'the sources of the company map: how people call the systems of the company, who reaches them, and the names of the tables that a Runtime told of, and no knowledge file':
    `company_sources company_source_keys company_source_ways company_sources_apart company_source_secrets studio_runtime_source_areas studio_runtime_sources studio_runtime_source_tables`,
  'what the lists of known weaknesses say of packages that anybody can get, and no knowledge file': `advisories advisory_ranges advisory_reads`,
  'which packages the code uses, in which files they are named, and who was told of a weakness, and no knowledge file': `security_packages security_package_files security_package_places security_package_notices`,
  'tests that attack a running copy of the product: its address, who agreed, and what got in, and no knowledge file': `attack_tests attack_test_targets attack_test_agreements attack_test_requests attack_test_findings`,
  'what an agent that drafts the company map did and left out, and no knowledge file': `company_draft_entries company_draft_runs company_draft_sources`,
  'which models of other programs came into the company map, and no knowledge file': `company_map_models`,
  'what became of a note or a term in the company map, and no knowledge file': `company_map_notes`,
  'where the boxes of the graph of the company map stand, and no knowledge file': `company_map_places`,
  'the repository that is the home of the company map, and which entry each file there is, and no knowledge file': `company_map_homes company_map_home_files`,
  'for which numbers of the company map a token is, and by what they may be split, and no knowledge file': `api_token_numbers`,
  'what changed in a source of the company map since an entry was right with it: the names of tables and columns, and no knowledge file': `company_map_looks company_map_table_prints company_map_key_counts`,
  'which lists of two databases were compared, what came out in numbers, the keys of the pairs, encrypted, what people said about them, and no knowledge file': `company_match_answers company_match_keeps company_match_pairs company_match_runs`,
  'what is weak in the code of a repository: words of whoever read the code, lines of it, and why a person closed it, and no knowledge file':
    `security_findings security_finding_places security_finding_events security_takes security_settings security_repairs`,
  'other scanners that are read, their projects and entries, and which groups of findings are repaired: names of files and packages of the code, and no knowledge file': `security_sources security_source_projects security_source_pages security_source_entries security_batches security_batch_pieces`,
  'which agents look into alarms, what they found out about incidents in words of an agent, what a channel was told, and a report that people write, and no knowledge file': `incident_agents incidents incident_alarms incident_events incident_messages`,
  'searches of the code of a repository: what a program lists of it and agents say about it, and what the team tells them about their code, and no knowledge file': `code_searches code_search_settings code_search_parts`,
  'which new lines of a branch are like public code, two lines of each of them, and what the organisation wants to happen then, and no knowledge file': `public_code_checks public_code_settings`,
  'what another program sent to the address of a scheduled task, without its keys, which task it is for, what is asked about it first, and what became of it, and no knowledge file':
    `cowork_tasks cowork_task_starts cowork_task_checks cowork_task_messages cowork_task_queues`,
  'when a repository was looked at for the tasks that listen to it, and which commits and reviews of its open pull requests were there, by their ids': `cowork_repository_looks`,
  'which tickets start an agent, what a webhook said of them by ids, and the comments of the agent there with its own questions, and no knowledge file':
    `ticket_agent_projects ticket_agent_news ticket_agent_runs ticket_agent_comments`,
  'which chat programs an organisation connected, who writes to the bot there, and what the bot says about threads, without a file': `cowork_chat_programs cowork_chat_installs cowork_chat_rooms cowork_chat_homes cowork_chat_accounts cowork_chat_conversations cowork_chat_events cowork_chat_messages`,
  'how far the tickets and change requests of a project are compared with its rules, and what that cost':
    `rule_reason_checks rule_reason_repositories rule_reason_rules rule_reason_jobs`,
  'numbers of tests, with their titles': `studio_test_numbers`,
  'the releases of agent packages, with the reports of their tests, what people wrote when they approved them, and the keys that sign them': `studio_releases studio_release_files studio_signing_keys studio_test_reports`,
  'what the merged work of a project was: the titles of its pull requests, commits and finished tickets, as its code and its tracker hold them, and what an agent makes of them': `past_work past_work_repositories past_work_sources past_work_items past_work_phases past_work_jobs`,
  'code that is probably never used, by the names in the repositories, and names of what production called, from a file that a person sends to the project': `usage_lists unused_code_looks unused_code_kept`,
  'what somebody writes to Nexgile about a project of another organisation, and the answer': `studio_given_reports`,
  'test data that a person makes, or that an owner brings into the tests as files of their own': `test_data_sets test_data_files test_data_tables`,
  'where test cases of another tool came from, out of a file that a person sends to the project': `test_case_origins test_case_import_tools`,
  'who calls an API: callers in a log that a person sends to the project, calls in its repositories, and what people write of both': `spec_apis spec_api_looks spec_api_look_repositories spec_api_logs
    spec_api_log_callers spec_api_callers spec_api_change_plans`,
  'the components of an SAP or Salesforce project, by the names in its repositories': `vendor_inventories vendor_objects vendor_files`,
  'what was measured of a system that runs, from a file of numbers that a person sends to the project': `measurement_imports measurement_series requirement_source_measurements`,
  'a question for documents that are not here yet, which goes with its answer': `knowledge_source_asks`,
  'the addresses of a project for emails, and that an email came, by a digest of its id': `knowledge_mail_addresses feedback_mail_addresses knowledge_mails`,
  'the relays of a company: their names, their public keys, the sources that their own file names, and the marks of requests they sent': `relays relay_nonces`,
  'what the code of a team needs, as the files of its repositories or a text of the organisation say, and what the builds of it printed, and no knowledge file': `environments environment_builds environment_build_log environment_proposals`,
  'which repositories have a code index on the platform, how each build goes, and the keys of its files': `hosted_code_indexes hosted_code_files`,
  'the copies of this service that answer questions to those indexes': `code_index_copies`,
  'the machines that a company connects for its workspaces: their names, what they have, how busy they are, the public halves of their keys, and ids of ours that are to be deleted on one': `own_machines own_machine_keys own_machine_certificates own_machine_leftovers own_machine_pools`,
  'the Runtimes of the agents that are connected with Studio: their names, their public keys, the ids of their areas, packages and agents, how many runs those had, how many wait for people, what each may use of a limit, and how their settings stood on each day': `studio_runtimes studio_runtime_use studio_runtime_nonces studio_runtime_numbers studio_runtime_agent_numbers studio_runtime_agents studio_runtime_areas studio_limit_shares studio_proof_days`,
  'the systems in the network of a company that its relays offer: their names and addresses, for which workspaces each is open, and who used which one how much': `relay_systems relay_system_uses`,
  'how many tries of a draft somebody asked for on a day, and what they cost': `studio_try_days`,
  'how bad a finding of a judge that comes with the program is in the organisation: its name and up to four numbers': `studio_judge_severities`,
  'how a chat went from a computer into a workspace or back: who sent it, how large it was and which chat it is there': `chat_moves`,
  'the chats and threads of workspaces as their runners say they are now, each with its name, its question and its last words, and only for as long as the workspace has it': `work_entries`,
  'creations that somebody published at an address: the versions, whom they are for, who came, what visitors wrote, and how far an organisation lets its people publish': `publications publication_versions publication_rows publication_rules`,
  'the addresses of apps that run in a workspace: the name of the chat, how the app is started, who made each and who has one open, and how far an organisation lets its people share': `previews preview_passes preview_guest_passes preview_rules`,
  'the copy of a chat that people of a workspace share with others, encrypted, only for as long as they share it, and with whom: what a chat says is in its workspace, where the report names it':
    `shared_chats shared_chat_people shared_chat_entries shared_chat_files shared_chat_words shared_chat_rules`,
  'the computers whose folders their people let their chats use: the name of each, never a folder or a file of it, and how far an organisation lets that go': `computers computer_rules`,
  'the trials that Nexgile runs: when each was made and ended, what it cost, who asked for it, who may open it, and which releases were sent to it': `studio_trials studio_trial_passes studio_trial_releases`,
  'the Runtimes for real work that Nexgile runs: their region, size, keys, settings and steps, the addresses that they may reach, and their own names with the certificates': `studio_hosted studio_hosted_addresses studio_hosted_domains studio_hosted_challenges`,
  'the whole copies of its database by when and how much, never what is in one, each time that one was brought back and why, its versions, and its exports': `studio_hosted_copies studio_hosted_restores studio_hosted_updates studio_hosted_exports`,
  'how often such a Runtime was there, what it takes beside its limits, the address that hears of a break, and who of Nexgile may look inside': `studio_hosted_looks studio_hosted_windows studio_hosted_breaks studio_hosted_watch studio_hosted_messages studio_hosted_doors`,
  'short names that people give the agents of Studio to find them again: folders, tags, roles, filters, and the names and choices of the notes that every agent has': `studio_registry_folders studio_registry_notes studio_registry_views studio_registry_fields`,
  'what was deleted of the knowledge and can be brought back, by its name and its folders: a file that is removed is taken out of it': `knowledge_deletions`,
  'folders and settings of a source, never a file of it': `knowledge_connections knowledge_folders knowledge_source_folders knowledge_sources knowledge_sync_runs`,
}
const NONE = Object.values(HOLDS_NONE).flatMap((tables) => tables.split(/\s+/).filter(Boolean))
const REPORTED = [...new Set([...SCANS.flatMap((s) => s.tables), QUALITY_TABLE])]

interface Column {
  table: string
  column: string
  type: string
}
/** The columns that can hold words: text, JSON, bytes and lists of text. */
async function wordColumns(): Promise<Column[]> {
  return (await w.t.admin`
    select c.table_name as "table", c.column_name as "column", case when c.data_type = 'ARRAY' then c.udt_name else c.data_type end as type
    from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
    where c.table_schema = 'public' and (c.data_type in ('text', 'character varying', 'json', 'jsonb', 'bytea') or c.udt_name in ('_text', '_varchar'))
    order by c.table_name, c.ordinal_position`) as Column[]
}

/** The tables that hold these words now, also in JSON, in a list or as bytes. */
async function tablesWith(words: string): Promise<string[]> {
  const out: string[] = []
  const byTable = Map.groupBy(await wordColumns(), (c) => c.table)
  for (const [table, columns] of byTable) {
    const any = columns.map((c) => (c.type === 'bytea' ? `position(convert_to($1, 'UTF8') in "${c.column}") > 0` : `position(lower($1) in lower("${c.column}"::text)) > 0`)).join(' or ')
    const [row] = (await w.t.admin.unsafe(`select exists (select 1 from "${table}" where ${any}) as there`, [words])) as Array<{ there: boolean }>
    if (row!.there) out.push(table)
  }
  return out.sort()
}

test('every table that can hold words is in one of the lists, once', async () => {
  const listed = [...GOES, ...CLEARED, ...REPORTED, ...FROM_REPORTED, ...SHORT_LIVED, ...NONE]
  const tables = [...new Set((await wordColumns()).map((c) => c.table))]
  // a new table: say above whether a removed file's words can be in it, and what happens to them (remove.ts, places.ts)
  expect(tables.filter((t) => !listed.includes(t))).toEqual([])
  expect(listed.filter((t) => !tables.includes(t) && t !== 'knowledge_fingerprints')).toEqual([])
  // the quotes of sources, open points and histories are cleared, and what a person wrote beside them is read
  const twice = listed.filter((t, i) => listed.indexOf(t) !== i)
  expect(twice.sort()).toEqual(['open_point_sides', 'requirement_source_files', 'requirement_sources', 'spec_past_versions', 'vendor_upgrade_findings'])
})

const sentenceOf = (mark: string) => `The ${mark} contract ends on 30 June and no other customer may ever hear of its price.`
const KEY = 'a'.repeat(64)
let made = 0

/** A copied file with two versions whose sentence stands in every table that can hold one; `mark` is a word of it, of its headings and of its name. */
async function fileEverywhere(mark: string) {
  const n = ++made
  const sentence = sentenceOf(mark)
  await clearSources()
  const c = await connection()
  const m = new MemoryConnector().put({ id: `original-${n}`, name: `${mark} closure.md`, text: `# The ${mark} deal\n\nVersion one: ${sentence}`, url: `https://docs.example.test/${mark}`, modifiedBy: `Ada ${mark}` })
  const source = await connected({ projectId: null, connectionId: c })
  const deps = depsWith([m])
  const ingest = createIngestHandler({ objects: w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: DEFAULT_KNOWLEDGE_CONFIG, enabled: () => true, auditSink: w.deps.auditSink }, conversionPlaces(() => 1), { synced: true })
  const convert = async (version: number) => {
    const [f] = await files(source)
    expect(await ingest({ fileId: f!.id, version }, { orgId: A, db: w.t.db, log: log.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now })).toBe('ready')
    return f!.id
  }
  await sync(source, { deps, options: MANY })
  await convert(1)
  m.change(`original-${n}`, { text: `# The ${mark} deal\n\nVersion two: ${sentence}\n\nAnd a second paragraph of the ${mark} deal.` })
  await sync(source, { deps, options: MANY })
  const file = await convert(2)

  // the rest of the file's own rows, and what quotes it
  const sql = w.t.admin
  const org = A
  await sql`insert into knowledge_pages (org_id, file_id, version, page, state, read_text, confidence) values (${org}, ${file}, 2, 1, 'read', ${sentence}, 90)`
  await sql`insert into knowledge_passages (id, org_id, file_id, version, heading_path, quote, key) values (gen_random_uuid(), ${org}, ${file}, 2, ${`{"The ${mark} deal"}`}::text[], ${sentence}, ${KEY})`
  await sql`insert into knowledge_chapters (org_id, file_id, reading, part_from, part_to, about) values (${org}, ${file}, 1, 0, 1, ${`About the ${mark} deal.`})`
  await sql`insert into knowledge_parts (org_id, file_id, version, part, total, markdown, facts) values (${org}, ${file}, 2, 9, 9, ${sentence}, '{}') on conflict do nothing`
  await sql`insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes) values (${org}, ${file}, 2, 'audio/mpeg', 10)`
  await sql`insert into knowledge_recording_parts (org_id, file_id, version, part, from_seconds, to_seconds, lines) values (${org}, ${file}, 2, 1, 0, 300, ${{ lines: [{ start: 1, end: 9, voice: 0, text: sentence }] }}::jsonb -> 'lines')`
  await sql`insert into knowledge_picture_descriptions (org_id, file_id, picture_key, state, by_agent, description) values (${org}, ${file}, ${'b'.repeat(32)}, 'confirmed', true, ${sentence})`
  await sql`insert into knowledge_chunk_vectors (chunk_id, org_id, model, embedding) select id, org_id, 'made-up', '{0.5}' from knowledge_chunks where file_id = ${file} limit 1`
  await sql`insert into knowledge_fingerprints (file_id, org_id, version, hashes, bands) values (${file}, ${org}, 2, array_fill(1, array[128]), array_fill(1, array[64])) on conflict do nothing`
  const run = ((await sql`select id from knowledge_sync_runs where source_id = ${source} limit 1`) as Array<{ id: string }>)[0]!.id
  await sql`insert into knowledge_sync_items (org_id, source_id, external_id, run_id, action, state, item) values (${org}, ${source}, ${`original-${n}`}, ${run}, 'copy', 'skipped', ${{ name: `${mark} closure.md` }}::jsonb)`
  await sql`insert into knowledge_source_nodes (org_id, source_id, node_id, kind, name, url, listing) values (${org}, ${source}, ${`original-${n}`}, 'page', ${`${mark} closure`}, ${`https://docs.example.test/${mark}`}, ${run})`

  await sql`insert into knowledge_meetings (id, org_id, source_id, external_id, ref, url, name, series, started_at, ended_at, agreed_at, outside_knew, brought_at)
    values (gen_random_uuid(), ${org}, ${source}, ${`original-${n}`}, 'made-up', ${`https://meet.example.test/${mark}`}, ${`${mark} closure`}, ${`${mark} weekly`}, now(), now(), now(), false, now())`
  // the list of the person whose copy it is
  await sql`insert into meeting_arrivals (id, org_id, project_id, connection_id, user_id, external_id, ref, url, name, series, started_at, ended_at, state, is_private, file_id, found_at, changed_at)
    select gen_random_uuid(), org_id, ${project}, connection_id, ${P.editor.userId}, ${`original-${n}`}, 'made-up', ${`https://meet.example.test/${mark}`}, ${`${mark} closure`}, ${`${mark} weekly`}, now(), now(), 'taken', true, ${file}, now(), now() from knowledge_sources where id = ${source}`
  await sql`insert into knowledge_threads (id, org_id, source_id, external_id, url, saved_at) values (gen_random_uuid(), ${org}, ${source}, ${`original-${n}`}, ${`https://chat.example.test/${mark}`}, now())`
  const doc = Bun.randomUUIDv7()
  const other = Bun.randomUUIDv7()
  for (const [id, name, markdown] of [
    [doc, `pricing-${n}`, `# Pricing\n\n${sentence}`],
    [other, `quoting-${n}`, '# Quoting\n\nNothing of it here.'],
  ] as const)
    await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${id}, ${org}, ${project}, 'steering', ${name}, ${name}, ${markdown}, ${KEY}, ${markdown.length})`
  await sql`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (gen_random_uuid(), ${org}, ${file}, 'document', ${doc})`
  const quoting = Bun.randomUUIDv7()
  await sql`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, source, file_id, file_version, label, heading_path, quote, quote_sha256, activated_at)
    values (${quoting}, ${org}, ${project}, ${other}, '1.1', 'knowledge', 'person', ${file}, 2, ${`${mark} closure.md`}, ${`{"The ${mark} deal"}`}::text[], ${sentence}, ${KEY}, now())`
  await sql`insert into requirement_source_files (source_id, org_id, project_id, file_id, passage, passage_key) values (${quoting}, ${org}, ${project}, ${file}, ${sentence}, ${KEY})`
  const point = Bun.randomUUIDv7()
  await sql`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${point}, ${org}, ${project}, ${n}, 'contradiction', 'open', 'Which date holds?', 'person')`
  await sql`insert into open_point_sides (id, org_id, project_id, point_id, position, kind, file_id, file_version, label, heading_path, quote, quote_sha256) values (gen_random_uuid(), ${org}, ${project}, ${point}, 1, 'knowledge', ${file}, 2, ${`${mark} closure.md`}, ${`{"The ${mark} deal"}`}::text[], ${sentence}, ${KEY})`
  await sql`insert into spec_past_versions (id, org_id, project_id, document_id, state, origin, taken_over_at, dated_on, quote, proof_file_id, proof_file_version, proof_file_name, proof_sha256, proof_url)
    values (gen_random_uuid(), ${org}, ${project}, ${other}, 'taken_over', 'file', now(), '2024-01-01', ${sentence}, ${file}, 2, ${`${mark} closure.md`}, ${KEY}, ${`https://docs.example.test/${mark}`})`
  const list = Bun.randomUUIDv7()
  await sql`insert into demand_lists (id, org_id, project_id, name, kind) values (${list}, ${org}, ${project}, ${`Tender ${n}`}, 'tender')`
  await sql`insert into demand_sections (id, org_id, list_id, edition, position, file_id, file_version, text_hash, chars, places, title, heading_path) values (gen_random_uuid(), ${org}, ${list}, 1, 0, ${file}, 2, ${KEY}, 10, 1, ${`The ${mark} deal`}, ${`{"The ${mark} deal"}`}::text[])`
  const standard = Bun.randomUUIDv7()
  const rule = Bun.randomUUIDv7()
  await sql`insert into design_standards (id, org_id, file_id, created_at) values (${standard}, ${org}, ${file}, now())`
  await sql`insert into design_standard_rules (id, org_id, standard_id, number, position, text, level, changed_at, created_at) values (${rule}, ${org}, ${standard}, '1', 0, ${sentence}, 'must', now(), now())`

  const upgrade = Bun.randomUUIDv7()
  await sql`insert into vendor_upgrades (id, org_id, project_id, platform, name, state, asked_at, created_at, updated_at) values (${upgrade}, ${org}, ${project}, 'salesforce', ${`Winter ${n}`}, 'waiting', now(), now(), now())`
  await sql`insert into vendor_upgrade_notes (org_id, project_id, upgrade_id, file_id, place) values (${org}, ${project}, ${upgrade}, ${file}, 0)`
  const kept = { name: 'ConnectApi.Other', goes: false, file: Bun.randomUUIDv7(), passage: 2 }
  await sql`insert into vendor_upgrade_findings (org_id, project_id, upgrade_id, repository_id, object_key, verdict, found, names)
    values (${org}, ${project}, ${upgrade}, gen_random_uuid(), 'k', 'touched', 'touched', ${[{ name: `${mark}.method`, goes: true, file, passage: 1 }, kept]}::jsonb)`

  const plan = Bun.randomUUIDv7()
  const compared = Bun.randomUUIDv7()
  await sql`insert into old_spec_plans (id, org_id, project_id, name) values (${plan}, ${org}, ${project}, 'Old specs')`
  await sql`insert into old_spec_files (id, org_id, project_id, plan_id, file_id, position, state, version) values (${compared}, ${org}, ${project}, ${plan}, ${file}, 1, 'done', 1)`
  await sql`insert into old_spec_findings (id, org_id, project_id, plan_id, plan_file_id, same_id, kind, quote, code_state) values (gen_random_uuid(), ${org}, ${project}, ${plan}, ${compared}, gen_random_uuid(), 'only_old', ${sentence}, 'not_found')`
  // OLD-4: a rule of the code that the file has too, in its words
  const feature = Bun.randomUUIDv7()
  const said = Bun.randomUUIDv7()
  await sql`insert into spec_documents (id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes) values (${feature}, ${org}, ${project}, 'feature', ${`closing-${n}`}, 'Closing', '', ${KEY}, 0)`
  await sql`insert into feature_rules (id, org_id, project_id, document_id, section, text, position) values (${said}, ${org}, ${project}, ${feature}, 'requirements', 'A deal closes in May.', 1)`
  await sql`insert into old_spec_rules (id, org_id, project_id, plan_id, rule_id, text_key, state, plan_file_id, version, quote, heading_path, looked_at) values (gen_random_uuid(), ${org}, ${project}, ${plan}, ${said}, ${KEY}, 'same', ${compared}, 1, ${sentence}, ${`{"The ${mark} deal"}`}::text[], now())`
  // SOU-5: an entry of the file as a change request, with the sentence that is the reason of a rule
  const wish = Bun.randomUUIDv7()
  await sql`insert into rule_wishes (id, org_id, project_id, kind, file_id, key, name, title, body, outcome, digest, created_at, updated_at)
    values (${wish}, ${org}, ${project}, 'request', ${file}, 'CR-1', 'CR-1', 'A deal', ${sentence}, 'done', ${'a'.repeat(32)}, now(), now())`
  await sql`insert into rule_reason_pairs (id, org_id, project_id, document_id, rule_id, wish_id, score, fit, waits, quote, rule_key, wish_digest, created_at, updated_at)
    values (gen_random_uuid(), ${org}, ${project}, ${feature}, ${said}, ${wish}, 0.9, 90, false, ${sentence}, ${KEY}, ${'a'.repeat(32)}, now(), now())`

  const meeting = Bun.randomUUIDv7()
  await sql`insert into spec_meeting_readings (id, org_id, project_id, file_id, file_version, words_hash, parts, parts_read, started_at, updated_at) values (${meeting}, ${org}, ${project}, ${file}, 2, ${KEY}, 1, 1, now(), now())`
  const decision = Bun.randomUUIDv7()
  await sql`insert into spec_meeting_points (id, org_id, project_id, reading_id, file_id, part, position, kind, text, short, quote, heading, speaker) values (${decision}, ${org}, ${project}, ${meeting}, ${file}, 1, 1, 'discussed', ${sentence}, ${`The end of the ${mark} deal`}, ${sentence}, ${`The ${mark} deal`}, ${`Ada ${mark}`})`
  await sql`insert into spec_meeting_questions (id, org_id, project_id, reading_id, file_id, decision_id, position, text, answers, own, state, words) values (gen_random_uuid(), ${org}, ${project}, ${meeting}, ${file}, ${decision}, 1, ${sentence}, ${[{ answer: mark, text: sentence }]}::jsonb, ${sentence}, 'answered', ${sentence})`

  // SOU-1: a long recovery run read it, and found something in it that no code does
  const recovery = Bun.randomUUIDv7()
  await sql`insert into recovery_runs (id, org_id, project_id, state, files_per_area, with_covered, with_tests, with_sources, started_at, ended_at) values (${recovery}, ${org}, ${project}, 'done', 60, false, false, true, now(), now())`
  await sql`insert into recovery_reads (id, org_id, run_id, message_id, file_id, reading, parts, chars, read_at) values (gen_random_uuid(), ${org}, ${recovery}, gen_random_uuid(), ${file}, 1, '{[0,1)}', 100, now())`
  await sql`insert into recovery_promises (id, org_id, run_id, message_id, says, file_id, file_version, label, heading_path, quote, quote_key, created_at)
    values (gen_random_uuid(), ${org}, ${recovery}, gen_random_uuid(), ${`The ${mark} deal closes in May`}, ${file}, 2, ${`pricing-${n}.md`}, ${`{"The ${mark} deal"}`}::text[], ${sentence}, ${KEY}, now())`
  await sql`insert into recovery_orders (id, org_id, run_id, file_id, label, quote, quote_key, created_at) values (gen_random_uuid(), ${org}, ${recovery}, ${file}, ${`pricing-${n}.md`}, ${sentence}, ${KEY}, now())`

  // TRC-9: what an agent wrote from the file and nobody let through yet
  await sql`insert into spec_held_texts (id, org_id, project_id, person_id, origin, caller, tool, content, file_ids, expires_at)
    values (gen_random_uuid(), ${org}, ${project}, ${P.admin.userId}, 'program', 'token:x', 'add_comment', ${{ arguments: { text: sentence } }}::jsonb, array[${file}]::uuid[], now() + interval '30 days')`

  // DRF-3: a draft of the company map reads it; what it says is in a word that counts since yesterday and is changed today
  const draft = Bun.randomUUIDv7()
  await sql`insert into company_draft_runs (org_id, id, person_id, about, model, most_usd, state, phase, created_at) values (${org}, ${draft}, ${P.admin.userId}, '{"sources":[],"areas":[]}'::jsonb, null, 1, 'asking', 'read', now())`
  await sql`insert into company_draft_papers (org_id, run_id, file_id, place, state) values (${org}, ${draft}, ${file}, 0, 'read')`
  await sql`insert into company_draft_work (org_id, run_id, part, data) values (${org}, ${draft}, ${`paper ${file}`}, ${{ name: `${mark} closure.md`, meanings: [{ sentences: [{ text: sentence }] }] }}::jsonb), (${org}, ${draft}, ${`piece ${file} abc 0000`}, ${{ text: sentence }}::jsonb), (${org}, ${draft}, 'paper other', '{"text":"something else"}'::jsonb)`
  await sql`insert into company_draft_questions (org_id, run_id, id, place, asks, question, asked_at) values (${org}, ${draft}, gen_random_uuid(), 0, 'which_table', ${{ text: 'Which one counts?', options: [], papers: [{ fileId: file, quote: sentence, place: 'page 1' }, { fileId: Bun.randomUUIDv7(), quote: 'Something else.', place: null }] }}::jsonb, now())`
  const ref = `${mark} closure.md`
  const word = (also: string[]) => ({ kind: 'word' as const, state: 'approved' as const, content: { id: `deal-${n}`, title: 'Deal', also, description: sentence, source: [{ kind: 'document', ref, quote: sentence, place: `The ${mark} deal`, digest: `sha256:${KEY}` }, { kind: 'person', ref: 'Adam Admin' }] } }) as unknown as CompanyEntry
  await w.t.db.withOrg(org, async (tx) => {
    const write = beginWrite(await lockMap(tx), now().getTime())
    const [was, is] = [word([]), word(['contract'])]
    const proposal = { ...is.content, avoid: ['sale'] }
    await writeEntries(tx, write, [{ entry: { ...is, proposals: [{ digest: await entryDigest({ kind: 'word', content: proposal }), content: proposal, found_at: now().toISOString() }] } as unknown as CompanyEntry, area: null, documents: { [ref]: file } }])
    await countFrom(tx, write, [{ key: { kind: 'word', id: `deal-${n}` }, area: null, text: { entry: was, state: 'approved', revision: 1, approved: { by: 'Adam Admin', at: now().toISOString(), digest: await entryDigest({ kind: 'word', content: was.content }) } as never, approvers: [P.admin.userId], documents: { [ref]: file } } }])
    await endWrite(tx, write, { by: P.admin.userId, decision: 'approve', entries: 1, note: '' })
  })

  // and the file says something else since then, which a person is asked about
  await sql`insert into company_map_watched (org_id, kind, entry_id, source, digest, state, seen, found_at, changes)
    values (${org}, 'word', ${`deal-${n}`}, ${`paper ${file}`}, ${`sha256:${KEY}`}, 'asked', 'x', now(), ${[{ code: 'words', place: 'x', is: `${sentence} Or not.` }]}::json)`

  const before = await tablesWith(mark)
  for (const table of ['company_map_entries', 'company_map_texts']) expect(before).toContain(table)
  // each table of the lists has the words now (or a row of the file, where it keeps no words)
  const wordless = ['knowledge_chunk_vectors', 'knowledge_fingerprints', 'knowledge_links', 'knowledge_recordings', 'design_standards', 'design_standard_results', 'vendor_upgrade_notes', 'old_spec_files', 'spec_meeting_readings', 'recovery_reads', 'company_draft_papers']
  expect([...GOES, ...CLEARED].filter((t) => !before.includes(t) && !wordless.includes(t))).toEqual([])
  for (const t of wordless.filter((x) => x !== 'design_standard_results')) expect([t, Number(((await sql.unsafe(`select count(*)::int as n from ${t} where org_id = $1`, [org])) as Array<{ n: number }>)[0]!.n) > 0]).toEqual([t, true])
  const keys = (await sql`select o.id, o.key, o.bucket from knowledge_versions v join objects o on o.id = v.object_id where v.file_id = ${file}`) as Array<{ id: string; key: string; bucket: 'objects' }>
  expect(keys.length).toBe(2)
  for (const k of keys) expect(await w.deps.objectStore.head(k.bucket, k.key)).not.toBeNull()
  return { source, file, doc, title: `pricing-${n}`, keys, upgrade, kept }
}

describe('a file whose words stand everywhere', () => {
  test('after its removal no table holds them, but those that the report names; its objects and every row about it are gone', async () => {
    const mark = 'zanzibarfalke'
    const { file, doc, title, keys, upgrade, kept } = await fileEverywhere(mark)
    const sql = w.t.admin
    const at = now()
    const { removals } = await w.t.db.withOrg(A, async (tx) => {
      await lockKnowledge(tx)
      return removeFile(tx, { audit: w.deps.auditSink }, { userId: P.admin.userId }, file, { reason: 'legal' }, at)
    })
    expect(removals.map((r) => r.fileId)).toEqual([file])
    expect(await createRemovalHandler({ objects: w.deps.objects })({}, { orgId: A, db: w.t.db, log: log.logger, now, signal: new AbortController().signal })).toEqual({ files: 1, places: 1 })

    // of an upgrade it stays that a name was there
    expect(((await sql`select names from vendor_upgrade_findings where upgrade_id = ${upgrade}`) as Array<{ names: unknown }>)[0]!.names).toEqual([{ name: '-', goes: true, file: null, passage: 0 }, kept])

    // what is left is the document, and the report names it
    expect(await tablesWith(mark)).toEqual(['spec_documents'])
    const report = await w.t.db.withOrg(A, (tx) => getRemoval(tx, removals[0]!.id, P.admin.userId))
    expect(report.removal).toMatchObject({ state: 'removed', placesState: 'known', versions: 2, quotesCleared: 3, reason: 'legal' })
    expect(report.places).toMatchObject([{ kind: 'document', objectId: doc, title, current: true, gone: false }])
    for (const k of keys) expect(await w.deps.objectStore.head(k.bucket, k.key)).toBeNull()

    // the word stands in the map with everything that is not out of the file, and is still what was approved
    const inMap = (await sql`select 'entry' as of, content, about, digest, sources::text as sources from company_map_entries where org_id = ${A} and entry_id like 'deal-%' union all select 'text', content, about, digest, sources::text from company_map_texts where org_id = ${A} and entry_id like 'deal-%' order by 1`) as Array<{ of: string; content: Record<string, unknown>; about: { approved?: { digest: string }; documents: object; proposals?: Array<{ digest: string; content: never }> }; digest: string; sources: string }>
    const gone = Object.values(inMap[0]!.about.documents)[0] as string
    expect(gone).not.toBe(file)
    expect(inMap.map((row) => [row.of, Object.keys(row.content), row.about.documents, row.sources])).toEqual(['entry', 'text'].map((of) => [of, ['id', 'title', 'also', 'source'], { [`deleted ${gone}`]: gone }, `{"document deleted ${gone}"}`]))
    for (const { content, digest } of inMap) expect([(content.source as unknown[]).length, digest]).toEqual([2, await entryDigest({ kind: 'word', content: content as never })])
    expect(inMap[1]!.about.approved!.digest).toBe(inMap[1]!.digest)
    for (const { digest, content } of inMap[0]!.about.proposals!) expect(digest).toBe(await entryDigest({ kind: 'word', content }))
    expect(((await sql`select jsonb_array_length(question -> 'papers') as n from company_draft_questions where org_id = ${A}`) as Array<{ n: number }>).map(({ n }) => n)).toEqual([1])
    expect(((await sql`select part from company_draft_work where org_id = ${A}`) as Array<{ part: string }>).map(({ part }) => part)).toEqual(['paper other'])

    // no row points at the file, in any table with a key to it
    const pointing = (await sql`
      select k.conrelid::regclass::text as "table", a.attname as "column" from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any(k.conkey)
      where k.contype = 'f' and k.confrelid = 'knowledge_files'::regclass and a.attname <> 'org_id' order by 1, 2`) as Array<{ table: string; column: string }>
    expect(pointing.length).toBeGreaterThan(15)
    for (const p of pointing) expect([p.table, p.column, Number(((await sql.unsafe(`select count(*)::int as n from ${p.table} where "${p.column}" = $1`, [file])) as Array<{ n: number }>)[0]!.n)]).toEqual([p.table, p.column, 0])
    // and its id is in its removal, the logs of what happened and the finished jobs only
    expect((await tablesWith(file)).filter((t) => !['audit_events', 'jobs', 'spec_activity', 'activity_events'].includes(t))).toEqual([])
  })

  test('with a label that says "do not copy" (SRC-15) its name and its place stay, and nothing that stood in it; its objects are gone', async () => {
    const mark = 'okapitraum'
    const { source, file, keys } = await fileEverywhere(mark)
    const label = Bun.randomUUIDv7()
    await w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule) values (${label}, ${A}, 'Secret', 'microsoft', 'no_copy')`
    await w.t.admin`update knowledge_files set source_label_ids = ${`{${label}}`}::uuid[], description = ${sentenceOf(mark)} where id = ${file}`
    expect(await createLabelContentsHandler({ objects: w.deps.objects, auditSink: w.deps.auditSink })({}, { orgId: A, db: w.t.db, log: log.logger, now, signal: new AbortController().signal })).toEqual({ files: 1 })

    // the document of a person quotes it, as after a removal
    expect(await tablesWith(sentenceOf(mark).slice(0, 60))).toEqual(['spec_documents'])
    expect(await tablesWith(`${mark} deal`)).toEqual([])
    // (of a thread that somebody saved, `knowledge_threads` has the link only: the next sync looks at it again; of a meeting its name, as here)
    expect((await tablesWith(mark)).filter((t) => !['knowledge_files', 'knowledge_versions', 'knowledge_sync_items', 'knowledge_source_nodes', 'knowledge_threads', 'knowledge_meetings', 'meeting_arrivals', 'company_map_entries', 'company_map_papers', 'company_map_texts', 'spec_documents'].includes(t))).toEqual([])
    for (const k of keys) expect(await w.deps.objectStore.head(k.bucket, k.key)).toBeNull()
    expect((await files(source)).map((f) => f.id)).toEqual([file])
    const [row] = (await w.t.admin`select status, refused_reason as reason, (select count(*)::int from knowledge_versions v where v.file_id = f.id) as versions from knowledge_files f where id = ${file}`) as Array<{ status: string; reason: string; versions: number }>
    expect(row).toEqual({ status: 'refused', reason: 'label:0', versions: 1 })
  })
})

describe('what the report reads', () => {
  /** Columns that cannot hold 40 characters of a file: one word of ours, a name of a branch, an id, a digest, a cursor, an address. */
  const NOT_READ: Record<string, string> = {
    spec_drawings: 'kind requirement',
    // the ids of criteria, and names of hosts
    spec_drawing_versions: 'marks reaches',
    spec_drawing_comments: '',
    // `opening_sentence` is worked out from the text, which is read, and again whenever the text changes
    spec_documents: 'kind name former_names markdown_sha256 lock sources_since_version design_scope export_path skill_source position repository_path authors_since_version agent_chats_since_version criterion_ids id_letters case_counts opening_sentence',
    spec_document_versions: 'kind name state markdown_sha256 source authors sources agent_chats requirement_sources',
    // `read_as`: a day or an amount, and what it means
    requirement_sources: 'anchor anchor_text kind url label heading_path quote_sha256 origin source source_ref wording_key confirm_note valid_seen_step valid_told_step read_as',
    requirement_source_files: 'passage_key state now_heading_path now_key now_quote',
    requirement_source_shared: '',
    shared_requirements: 'anchor requirement_id',
    shared_requirement_versions: 'requirement_id',
    spec_past_versions: 'state origin version_label author approved_by source_name proof_file_name proof_sha256 proof_url corrected',
    feature_rules: 'ref section heading kind text_key confirmed_key confirmed_expert',
    rule_checks: 'state wording_key evidence_key right_key expert_name expert_key',
    rule_check_answers: 'state',
    rule_verdicts: 'anchor before_key wording_key code code_key state reason verdict commit_sha to_place place_error',
    rule_samples: 'seed ended_because',
    rule_sample_layers: '',
    rule_sample_rules: 'ref text_key code_key',
    rule_sample_grades: 'answer expert_name expert_key sure',
    rule_sample_files: 'name sha256 expert state sample_was',
    rule_sample_file_rows: 'sheet expert said answer sure problem effect',
    word_changes: 'way state putting pause error terms',
    word_change_texts: 'kind ref before_key after_key made_by state step reason',
    word_change_jobs: 'step error',
    value_changes: 'kind change_key how state meaning meaning_error error',
    value_change_places: 'found_on page_kind field ref mark fit means judged_by stays state wanted reason',
    value_change_looks: '',
    outside_action_lists: 'made_from state problem',
    outside_actions: 'kind system state reason account_name',
    feature_recheck_items: 'verdict reason commits pairs state error rights',
    fork_comparison_items: 'area verdict cause reason pairs places digest state error',
    feature_comparison_rows: 'result',
    design_standard_exceptions: 'state',
    spec_suggestions: 'source source_ref source_key kind after_sha256 status',
    spec_comment_threads: 'status agent_rating rated_skill_ids kind not_a_problem_of asked_problem raised_from flag_mark flag_place',
    spec_comments: 'source source_ref mentions verdict',
    spec_review_questions: 'model',
    specs: 'slug type workflow approval_policy approval_steps',
    spec_phase_approvals: 'phase source step_id step_name contracts guest_domain signed_name',
    spec_phase_reopens: 'phase source cause phases step_name',
    spec_rule_changes: 'criterion_id action status source source_ref',
    spec_agent_chats: 'context model_connection model_id model_word',
    spec_agent_chat_messages: 'role status model',
    depth_checks: 'began state reason counts sources_sha model',
    depth_check_requirements: 'page_key anchor text_sha',
    page_take_pages: 'proposal_id document_type state problem stays drawn',
    spec_agent_chat_helpers: 'state reason',
    several_answers: 'state reason models sources_sha',
    spec_agent_chat_attachments: 'name content_type sha256 status reason reading_report',
    automation_pending_calls: 'tool status',
    agent_jobs: 'kind target source status base_versions runner_session_id model model_word answer_model error_code base_commit',
    work_items: 'status priority type requirement_ids blocked_source canceled_from task_ref order_key model_word',
    work_item_comments: 'source source_ref',
    spec_work_item_shared_chats: '',
    work_item_events: 'source field source_ref',
    work_item_runs: 'base_branch source mode forced_waits story_id waits_for held_by status status_sync thread_id runner_project_id branch pr_url thread_state sync_key error_code error_message enabled_source_slugs model_word models',
    work_item_run_steps: 'step state reason numbers told_key models',
    work_item_run_tries: 'state kind refused told_key',
    work_item_run_films: 'video_sha256 picture_token upload_id',
    work_item_run_changes: '',
    work_item_status_proposals: 'proposed_status verdict base_commit state',
    work_item_context_links: 'kind heading',
    // numbers of requirements, and a hash
    work_item_requirement_words: 'criterion_id whole told',
    test_cases: 'status source source_ref variant_mark',
    test_comments: 'target_type source source_ref mentions',
    test_case_rules: 'status source rule_key limit_value side',
    test_case_events: 'source source_ref field',
    test_executions: 'result recorded_source',
    test_execution_events: 'source source_ref field',
    test_runs: 'environment status system variant',
    test_agent_runs: 'status environment_url browser_environment execution_ids turn_evidence error_code',
    test_bugs: 'status evidence_ids source source_ref',
    test_bug_events: 'source source_ref field',
    demands: 'number number_key text_key kind heading_path status pending change previous_number source',
    demand_answers: 'state reopened_from',
    demand_requirements: 'anchor status source',
    requirement_case_lists: '',
    requirement_case_states: 'anchor case_id state source gone_sha text_sha',
    requirement_scope: 'anchor importance effort_size cut_from',
    feature_map_places: '',
    project_goals: '',
    goal_changes: '',
    requirement_goals: 'anchor status source outcome outcome_sha importance_before',
    document_mark_removals: '',
    control_proofs: 'kind url',
    open_points: 'kind state source source_ref rule_ref rule_key evidence_keys verdict',
    old_spec_decisions: 'kind outcome old_keys now_keys now_side',
    open_point_sides: 'kind url label heading_path quote_sha256 passage_keys',
    // the pull request's title and author, and those of a commit, are the Git host's; the names and shapes of code are no sentences
    drift_differences: 'state sides pr_title pr_author responsible_why opinion_side ended_why ended_commit changes_problem reopened_by',
    drift_difference_places: 'kind anchor commit_sha path names shapes by_name change_for change_commit change_author change_words',
    open_point_events: 'event source',
    question_sets: 'state',
    question_set_questions: 'kind unit same_key',
    question_asks: 'state value_key',
    question_outcomes: 'same_key kind answers_key',
    // `kind` is one of three words, and `message_ids` are ids of letters and digits that an application makes (BTN-1)
    feedback_items: 'source submitter status kind message_ids',
    feedback_quotes: '',
    feedback_replies: '',
    // names of a service, an environment and a tool's own word for how bad it is; the texts beside them are looked through
    feedback_alarms: 'tool fingerprint state service environment severity link message_ids',
    feedback_themes: 'status type priority',
    feedback_theme_cases: 'state figures result',
    feedback_theme_decisions: 'decision',
    feedback_theme_answers: 'answer suggested',
    // names of versions; the message to the people who wrote is looked through
    feedback_theme_lives: 'source version ended back_version',
    feedback_theme_verdicts: 'verdict answer back_version rests_on read facts links rests source',
    tracker_items: 'key type_id status_id type status category parent_key left_out digest state comments_out',
    tracker_comments: 'author',
    spec_terms: 'term_key language allowed avoid code_name state source',
    spec_templates: 'template_type markdown_sha256',
    parity_items: 'level old_ref old_digest old_gone state decision look_again',
    parity_targets: 'ref digest gone',
    parity_proposals: 'state features rules',
    parity_events: 'kind',
    parity_plans: 'new_feature_title old_project_name old_feature_title synced',
    parity_steps: 'features records places_answer',
    parity_run_rules: 'field condition groups',
    parity_run_groups: 'field pattern key state again',
    // which work item was made for what it leaves behind
    feature_retirements: 'state parts',
    feature_retirement_work: 'decision',
    parity_closing_points: 'kind made_by proof_kind',
    parity_closing_dates: 'kind made_by role',
    lost_programs: 'kind test_address production',
    lost_program_screens: 'name_key unchecked picture_name',
    lost_program_tries: 'field picture_name',
    lost_program_notes: 'kind item_key',
    product_merge_rows: 'choice side difference_rules difference_from',
    product_merge_features: 'side risk',
    vendor_upgrades: 'platform state',
    // the names of the notes: cleared with their file
    vendor_upgrade_findings: 'object_key verdict found names said said_about',
    vendor_risks: 'platform way risk',
    cutover_plans: 'time_zone starts_at ends_at',
    cutover_steps: 'kind owner_name deputy_name starts_at waits_for',
    cutover_runs: 'kind outcome',
    cutover_entries: 'kind open_steps',
    spec_releases: 'kind state scope counts specs_root steering_root',
    spec_release_records: 'section',
    spec_release_documents: 'kind name position export_path spec_slug spec_type',
    automations: 'restrictions accepted_restrictions paused_reason recommended_id',
    automation_notes: '',
    automation_note_versions: 'kind',
    automation_note_changes: 'state',
    spec_projects: 'key former_keys visibility settings drift_checks drift_conclusion_on_difference kind release_policy standards_kinds places_word scope_settings time_zone',
    spec_design_categories: '',
    // ids, times and numbers alone in `seen`, `evidence`, `places` and `counts`
    skill_proposals: 'kind state seen evidence helped',
    skill_learning_runs: 'stage places counts checks',
    spec_project_phases: '',
    repository_creations: 'template_name full_name host_group_id state',
    handover_things: 'kind object_id state from_name',
    library_skills: 'state target',
    studio_projects: 'access',
    studio_chats: 'purpose',
    // `reading` holds three numbers: how far an answer is with the documents
    studio_chat_messages: 'role status error_code note model reading',
    studio_drafts: '',
    studio_chat_documents: '',
    studio_chat_readings: 'question model',
    // the reason and the words are read
    studio_project_locks: 'path',
    studio_unlock_asks: '',
    // the names, the message, the decisions and the address at the Git host are read
    studio_promotions: 'way state approved_before',
    studio_promotion_answers: 'said',
    studio_versions: 'made_by kept_for',
    studio_files: 'path sha256',
    studio_git_links: 'folder branch mode place request others decision pushed_commit start start_commit outside',
    // the title, the owner and the names of the sources are in the content too
    // the title, the owner, the names of the sources and the words for the search are in the content too
    // of each change that waits beside an entry, `beside` has the sources and the names of other entries, as `own` and `names` have them of the entry itself
    company_map_entries: 'kind entry_id state digest title owner risk alone sources words names own beside needs needs_before',
    company_map_texts: 'kind entry_id state digest title owner risk alone sources words names own needs needs_before meaning',
    company_map_decisions: 'kind entry_id decision digest digest_after needs',
    studio_map_entries: 'kind entry_id state digest title owner risk alone sources',
    studio_map_decisions: 'kind entry_id decision digest digest_after',
    // TOL-3: the id of the call is in what it said before too
    studio_tool_text_rounds: 'source_kind language work',
    studio_tool_text_proposals: 'kind entry_id state model',
    studio_store_versions: 'state area digest',
    studio_given_versions: 'state area industry licence digest',
    // the name is made out of the first title, and is that of a folder
    studio_texts: 'name owner_role audience proposed',
    // `upstream`: files of a repository outside as they stand there, beside the own ones, which are read
    studio_text_versions: 'sha256 state folder_sha256 notices source origin_sum upstream',
    studio_text_files: 'path sha256',
    studio_registry_outside: 'address does card_address problem owner_role tags',
    // the name is read as somebody wrote it, and `agent` is the name of a file
    studio_registry_values: 'agent name_key',
    studio_decision_tables: 'name owner_role',
    studio_decision_table_versions: 'fits state',
    studio_judges: 'name',
    studio_judge_versions: 'counts_as looks_at language state',
    project_requests: 'to_project_name state',
    expert_interviews: 'state error_code',
    expert_questions: 'kind state',
    expert_statements: 'what section state problem added',
    urgent_fixes: 'origin pr_url pr_author pr_state draft_state draft_reason state test_path',
    restricted_findings: 'kind severity state source_ref',
    change_requests: 'state release_name currency policy outside_name outside_domain decision source',
    change_request_decisions: 'step_id step_name decision guest_domain signed_name source',
    spec_impact_marks: 'entry_key print mark',
    spec_impact_reports: 'status counts missing starts_key design_sha256',
    uncovered_code: 'folder files first_commit',
    // hashes of lines and paths; the reason a person wrote is read
    release_fixes: 'branch also_on commit_sha change_key places answer main_commit outcome on_main_commit',
    // the page that an area writes, by its kind and its names
    recovery_areas: 'repository_name name paths state commit_sha last_error words branch page page_key page_name',
      // `models` and `away`: the names of models and connections
    recovery_runs: 'state pause error repositories kind model_word way report models away left_out',
    recovery_report_lines: 'same_key same_as costs weighed_by choice',
    recovery_features: 'code places state changed changed_by page_name',
    recovery_tree_changes: 'changed_by state error',
    // names and paths of files and documents; what an agent found in them is read
    recovery_readings: 'kind commit_sha part state error model',
    programme_releases: 'state',
    programme_release_projects: 'project_name project_release_name numbers',
    programme_weeks: 'numbers written_by',
    project_topics: 'topic finding',
  }

  /** Tables that a query needs for the project or the document of a row; they hold none of the words. */
  const ONLY_JOINED = ['demand_lists', 'tracker_projects', 'feature_comparison_features', 'feature_comparison_cells']

  test('each query finds a sentence in every column of its tables that can hold one', async () => {
    const sql = w.t.admin
    const columns = await wordColumns()
    // tables with the same columns and no conditions: the queries run on them, a row in each, every id the same
    await sql.unsafe('create schema scans')
    const id = Bun.randomUUIDv7()
    const missing: string[] = []
    for (const table of new Set([...SCANS.flatMap((s) => s.tables), ...ONLY_JOINED])) {
      await sql.unsafe(`create table scans."${table}" (like public."${table}")`)
      const all = (await sql`select column_name as name, data_type as type, is_nullable = 'NO' as needed from information_schema.columns where table_schema = 'scans' and table_name = ${table}`) as Array<{ name: string; type: string; needed: boolean }>
      for (const c of all.filter((x) => x.needed)) await sql.unsafe(`alter table scans."${table}" alter column "${c.name}" drop not null`)
      const words = new Map(columns.filter((c) => c.table === table).map((c) => [c.column, c.type]))
      const values = all.flatMap(({ name, type }): Array<[string, string]> => {
        if (name === 'org_id') return [[name, `'${A}'`]]
        if (type === 'uuid') return [[name, `'${id}'`]]
        const kind = words.get(name)
        const sentence = `This sentence stands in the column ${table}.${name} and nowhere else.`
        if (kind === 'jsonb' || kind === 'json') return [[name, `'${JSON.stringify([{ deep: { down: sentence } }])}'`]]
        if (kind === '_text') return [[name, `array['${sentence}']`]]
        if (kind === 'text') return [[name, `'${sentence}'`]]
        return []
      })
      await sql.unsafe(`insert into scans."${table}" (${values.map(([n]) => `"${n}"`).join(', ')}) values (${values.map(([, v]) => v).join(', ')})`)
      for (const c of all.filter((x) => x.name === 'created_at')) await sql.unsafe(`update scans."${table}" set "${c.name}" = now()`)
    }
    await sql.unsafe('grant usage on schema scans to public; grant select on all tables in schema scans to public')

    for (const scan of SCANS) {
      // both kinds of comments of tests are in one table
      if (scan.tables.includes('test_comments')) await sql`update scans.test_comments set target_type = ${scan.kind === 'test_case' ? 'test_case' : 'test_bug'}`
      const read = async () =>
        JSON.stringify(
          await w.t.db.withOrg(A, async (tx) => {
            await tx.sql`select set_config('search_path', 'scans, public', true)`
            return [await scan.read(tx, '00000000-0000-0000-0000-000000000000', 10), scan.kind === 'document' ? await tx.sql`select markdown from spec_document_versions where org_id = ${A}` : scan.kind === 'drawing' ? await tx.sql`select html from spec_drawing_versions where org_id = ${A}` : []]
          }),
        )
      let seen = await read()
      if (scan.kind === 'document') {
        // a source that is not removed says what its quote was
        await sql`update scans.requirement_sources set removed_at = null`
        seen += await read()
      }
      for (const table of scan.tables) {
        const skipped = (NOT_READ[table] ?? '').split(' ')
        for (const c of columns.filter((x) => x.table === table && x.type !== 'bytea')) {
          const found = seen.includes(`the column ${table}.${c.column} and`)
          if (found === skipped.includes(c.column)) missing.push(`${table}.${c.column}: ${found ? 'is read, and the list says it is not' : 'is not read'}`)
        }
      }
    }
    await sql.unsafe('drop schema scans cascade')
    expect(missing).toEqual([])
  })

  test('every kind of place has a query or is found by itself', () => {
    const kinds = new Set<KnowledgeRemovalPlaceKind>([...SCANS.map((s) => s.kind), 'quality_question', 'knowledge_file'])
    expect([...kinds].sort()).toEqual([...KNOWLEDGE_REMOVAL_PLACE_KINDS].sort())
  })
})
