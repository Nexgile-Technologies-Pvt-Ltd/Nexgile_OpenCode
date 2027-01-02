/**
 * What `after-restore.ts` takes from the replaced database into the restored copy, table by table, in the order in which it is done (what others
 * belong to comes first). The world did not go back with the database: the runners of that hour still run, what was sent is sent, money was spent, and
 * somebody whose access was ended must not have it again.
 *
 * Of a job that the copy knows it does not take that it is done: what it did to the rows is lost, so it has to run again, and the tables that hold what
 * left the house (`email_outbox`, `push_deliveries`, `cowork_chat_messages`, …) keep it from sending anything twice. Only the jobs that still waited and
 * that the copy does not know come along, such as the one that removes the disk of a deleted workspace in a week. `webhook_deliveries` is not here for the
 * same reason: a delivery that the host sends again has to count as new.
 *
 * `__tests__/after-restore.integration.ts` checks every name against the migrated database, and that each table that lets somebody in is named here or in
 * `NOT_TAKEN`.
 */

/** `given` only when it is asked for: whoever broke something may also have given rights. */
export const GROUPS = ['switches', 'keys', 'given', 'taken', 'rules', 'world', 'money', 'record'] as const
export type Group = (typeof GROUPS)[number]

export const GROUP_WORDS: Record<Group, string> = {
  switches: 'the kill switches and the settings of the platform, as they were last',
  keys: 'the keys that something was encrypted or signed with since',
  given: 'what was given to people since: accounts, memberships, rights, tokens, shared links (only with --with given)',
  taken: 'what was taken from people since: ended sign-ins, tokens, links and rights, and people who were removed',
  rules: 'the rules and limits of the organisations, as they were last',
  world: 'what goes on outside the database: workspaces and their runners, threads, messages that were sent, renewed sign-ins',
  money: 'what was spent and billed',
  record: 'the audit log',
}

export interface Rule {
  table: string
  group: Group
  /** Rows by their primary key: `new` ones are added, `changed` ones overwritten, `all` is both. */
  rows?: 'new' | 'changed' | 'all'
  /** Of a changed row only these columns. */
  columns?: readonly string[]
  /** Which rows of the replaced database are looked at; `$1` is the time the copy is from. Without it all of them. */
  where?: string
  /** Each list is set where the copy has nothing in its first column, which is a time, and the replaced database has something since. */
  ends?: ReadonlyArray<readonly string[]>
  /** A column that is only ever taken down, from the last of these values to the first. */
  lowers?: Readonly<Record<string, readonly string[]>>
  /** Rows that the replaced database no longer has go from the copy. */
  gone?: true
  /** New rows only where this column names a row of that table which this run brought. */
  onlyWithNew?: { column: string; table: string }
}

const OFF = ['false', 'true'] as const
const since = (...columns: string[]) => columns.map((c) => `${c} >= $1`).join(' or ')

const SWITCHES: Rule[] = [
  { table: 'feature_flags', group: 'switches', rows: 'all', gone: true },
  { table: 'feature_flag_changes', group: 'switches', rows: 'new', where: since('changed_at') },
  { table: 'platform_settings', group: 'switches', rows: 'all', gone: true },
]

const KEYS: Rule[] = [
  { table: 'org_keys', group: 'keys', rows: 'all' },
  { table: 'org_customer_keys', group: 'keys', rows: 'all' },
  { table: 'signing_keys', group: 'keys', rows: 'all' },
  { table: 'identity_keys', group: 'keys', rows: 'all' },
  { table: 'push_keys', group: 'keys', rows: 'all' },
  { table: 'studio_signing_keys', group: 'keys', rows: 'all' },
]

const MEMBER_ROLES = ['viewer', 'editor', 'admin', 'owner'] as const

/** Who may come in, and with what. `taken` runs without being asked, `given` only when it is. */
const TAKEN: Rule[] = [
  { table: 'deletion_requests', group: 'taken', rows: 'new', where: since('requested_at'), ends: [['cancelled_at']] },
  { table: 'users', group: 'taken', ends: [['disabled_at'], ['deleted_at'], ['suspended_at', 'suspended_reason', 'suspended_by']] },
  { table: 'organizations', group: 'taken', ends: [['deleted_at'], ['suspended_at', 'suspended_reason', 'suspended_by'], ['automations_paused_at', 'automations_paused_by']] },
  { table: 'user_identities', group: 'taken', gone: true },
  { table: 'user_sessions', group: 'taken', ends: [['revoked_at', 'revoked_reason']] },
  { table: 'memberships', group: 'taken', gone: true, lowers: { role: MEMBER_ROLES, studio_approver: OFF, auditor: OFF }, ends: [['ends_at', 'ends_set_by']] },
  { table: 'invitations', group: 'taken', gone: true, ends: [['revoked_at']] },
  { table: 'setup_handovers', group: 'taken', ends: [['revoked_at']] },
  { table: 'first_owner_links', group: 'taken', gone: true },
  { table: 'guest_invitations', group: 'taken', ends: [['revoked_at']] },
  { table: 'org_guests', group: 'taken', ends: [['ended_at', 'ended_by', 'end_reason']] },
  { table: 'org_guest_grants', group: 'taken', ends: [['ended_at', 'ended_by'], ['paused_at']] },
  { table: 'org_directory_people', group: 'taken', gone: true, lowers: { active: OFF } },
  { table: 'org_directory_members', group: 'taken', gone: true },
  { table: 'org_group_members', group: 'taken', gone: true },
  { table: 'org_role_grants', group: 'taken', gone: true },
  { table: 'org_unit_people', group: 'taken', gone: true },
  { table: 'person_deputies', group: 'taken', gone: true },
  { table: 'api_tokens', group: 'taken', gone: true, ends: [['revoked_at', 'revoked_by', 'revoked_reason']] },
  { table: 'oauth_clients', group: 'taken', ends: [['disabled_at']] },
  { table: 'oauth_grants', group: 'taken', ends: [['revoked_at', 'revoked_reason']] },
  { table: 'oauth_tokens', group: 'taken', ends: [['revoked_at'], ['rotated_at']] },
  { table: 'spec_project_members', group: 'taken', gone: true },
  { table: 'spec_project_area_members', group: 'taken', gone: true },
  { table: 'studio_project_people', group: 'taken', gone: true },
  { table: 'studio_given_projects', group: 'taken', ends: [['ended_at', 'ended_as', 'ended_by', 'end_reason']] },
  { table: 'studio_runtimes', group: 'taken', ends: [['taken_back_at']] },
  { table: 'workspace_access', group: 'taken', gone: true },
  { table: 'workspace_access_held', group: 'taken', rows: 'new', where: since('held_at') },
  { table: 'workspace_repository_allowances', group: 'taken', gone: true },
  { table: 'previews', group: 'taken', ends: [['ended_at', 'ended_by', 'end_reason']] },
  { table: 'preview_people', group: 'taken', gone: true },
  { table: 'publications', group: 'taken', ends: [['ended_at', 'end_reason']] },
  { table: 'publication_people', group: 'taken', gone: true },
  { table: 'shared_chats', group: 'taken', gone: true },
  { table: 'shared_chat_people', group: 'taken', gone: true },
  { table: 'computers', group: 'taken', ends: [['ended_at', 'end_reason']] },
  { table: 'own_machines', group: 'taken', ends: [['removed_at', 'removed_by'], ['paused_at', 'paused_by']] },
  { table: 'own_machine_keys', group: 'taken', ends: [['ended_at'], ['used_at', 'used_by']] },
  { table: 'own_machine_certificates', group: 'taken', ends: [['ended_at', 'ended_reason']] },
  { table: 'own_machine_pools', group: 'taken', ends: [['removed_at', 'removed_by']] },
  { table: 'own_machine_people', group: 'taken', gone: true },
  { table: 'own_machine_pool_people', group: 'taken', gone: true },
  { table: 'relays', group: 'taken', gone: true },
  { table: 'push_devices', group: 'taken', ends: [['ended_at', 'ended_why']] },
  { table: 'browser_sign_ins', group: 'taken', ends: [['ended_at', 'ended_by', 'end_reason']] },
  { table: 'secrets', group: 'taken', gone: true },
  { table: 'personal_secrets', group: 'taken', gone: true },
  { table: 'personal_secret_places', group: 'taken', gone: true },
  { table: 'org_ai_connections', group: 'taken', gone: true },
  { table: 'person_git_accounts', group: 'taken', gone: true },
  { table: 'person_source_sign_ins', group: 'taken', gone: true, ends: [['ended_at']] },
  { table: 'connected_system_people', group: 'taken', gone: true },
  { table: 'outside_action_accounts', group: 'taken', gone: true, ends: [['ended_at']] },
  { table: 'data_connections', group: 'taken', gone: true },
  { table: 'data_connection_people', group: 'taken', gone: true },
  { table: 'data_person_accounts', group: 'taken', gone: true },
  { table: 'commit_signing_keys', group: 'taken', gone: true, ends: [['ends_at']] },
  { table: 'git_installations', group: 'taken', ends: [['removed_at'], ['suspended_at']] },
  { table: 'git_token_credentials', group: 'taken', gone: true },
  { table: 'git_person_apps', group: 'taken', gone: true },
  { table: 'restricted_finding_people', group: 'taken', gone: true },
  { table: 'question_set_people', group: 'taken', ends: [['ended_at']] },
  { table: 'feedback_senders', group: 'taken', gone: true, lowers: { enabled: OFF } },
  { table: 'feedback_alarm_addresses', group: 'taken', gone: true, lowers: { enabled: OFF } },
  { table: 'spec_test_account_secrets', group: 'taken', gone: true },
  { table: 'studio_finding_chats', group: 'taken', gone: true, lowers: { is_on: OFF } },
  { table: 'repositories', group: 'taken', ends: [['removed_at']] },
  { table: 'automations', group: 'taken', gone: true, lowers: { enabled: OFF } },
  { table: 'cowork_task_starts', group: 'taken', gone: true, lowers: { enabled: OFF } },
  { table: 'cowork_callback_hosts', group: 'taken', gone: true },
  { table: 'cowork_chat_programs', group: 'taken', gone: true, ends: [['paused_at']] },
  // An attempt to sign in counts once, whatever happened to the database
  { table: 'oauth_codes', group: 'taken', ends: [['used_at']] },
  { table: 'email_sign_in_codes', group: 'taken', ends: [['consumed_at']] },
  { table: 'org_address_ways_back', group: 'taken', ends: [['used_at', 'session_id']] },
  { table: 'sso_saml_assertions', group: 'taken', rows: 'new' },
  { table: 'relay_nonces', group: 'taken', rows: 'new' },
  { table: 'email_suppressions', group: 'taken', rows: 'new', where: since('created_at') },
]

const given = (table: string): Rule => ({ table, group: 'given', rows: 'all' })
/** People and their rights, before the rest: in this order, for the later ones belong to the earlier ones. */
const GIVEN_PEOPLE: Rule[] = [
  'users', 'organizations', 'user_identities', 'memberships', 'org_groups', 'org_roles', 'org_units', 'org_directory_groups', 'org_directory_people', 'org_directory_members', 'org_group_members',
  'org_role_grants', 'org_unit_people', 'person_deputies', 'user_sessions', 'invitations', 'org_guests', 'guest_invitations', 'oauth_clients', 'api_tokens', 'api_token_workspaces',
  'oauth_grants', 'oauth_tokens', 'git_installations', 'repositories', 'spec_projects', 'spec_project_members', 'studio_projects', 'studio_project_people', 'org_guest_grants', 'push_devices', 'computers',
  'own_machines', 'own_machine_certificates', 'own_machine_pools', 'own_machine_people', 'own_machine_pool_people',
].map(given)
/** What they connected and shared, after the workspaces that it is of. */
const GIVEN_THINGS: Rule[] = [
  'workspace_access', 'secrets', 'personal_secrets', 'personal_secret_places', 'org_ai_connections', 'git_token_credentials', 'git_person_apps', 'person_git_accounts', 'person_source_sign_ins',
  'connected_system_people', 'outside_action_accounts', 'commit_signing_keys', 'previews', 'preview_people', 'publications', 'publication_versions', 'publication_people', 'shared_chats',
  'shared_chat_people', 'automations', 'cowork_task_starts', 'cowork_callback_hosts', 'cowork_chat_programs',
].map(given)

const RULES: Rule[] = [
  'org_address_lists', 'org_address_ranges', 'org_agent_limits', 'org_ai_policies', 'org_ai_settings', 'org_ai_connection_workspaces', 'org_containers', 'org_git_settings', 'org_guest_settings',
  'org_identity_providers', 'org_domains', 'org_rule_sets', 'org_rule_set_places', 'org_message_rules', 'org_message_rules_for_all', 'org_plugin_rules', 'org_studio_parts', 'org_unit_rules',
  'org_roles', 'cowork_closed_doors', 'computer_rules', 'preview_rules', 'publication_rules', 'shared_chat_rules', 'tunnel_rules', 'personal_secret_rules', 'person_sources', 'public_code_settings',
  'review_approval_rules', 'review_repositories', 'comment_command_repositories', 'outside_action_kinds', 'spend_budgets', 'spend_group_budgets', 'api_token_workspaces',
].map((table): Rule => ({ table, group: 'rules', rows: 'all', gone: true }))

/** A sign-in that a host renewed since: with the one of the copy it refuses us. */
const renewed = (table: string): Rule => ({ table, group: 'world', rows: 'changed' })

const WORLD: Rule[] = [
  { table: 'own_machines', group: 'world', rows: 'changed' },
  { table: 'own_machine_certificates', group: 'world', rows: 'all' },
  renewed('relays'),
  { table: 'git_installations', group: 'world', rows: 'changed' },
  ...['git_token_credentials', 'person_git_accounts', 'person_source_sign_ins', 'connected_system_people', 'outside_action_accounts', 'data_connections', 'data_person_accounts', 'knowledge_connections',
    'publish_targets', 'browser_sign_ins', 'org_ai_connections', 'cowork_chat_programs', 'secrets', 'personal_secrets', 'git_person_apps', 'feedback_senders', 'feedback_alarm_addresses', 'spec_test_account_secrets',
    'studio_finding_chats'].map(renewed),
  { table: 'repositories', group: 'world', rows: 'changed', columns: ['full_name', 'default_branch', 'private', 'archived', 'html_url', 'clone_url'] },
  { table: 'workspaces', group: 'world', rows: 'all' },
  { table: 'workspace_keys', group: 'world', rows: 'all' },
  // The files themselves lie in the object store, which did not go back: without its row nobody would ever delete one
  { table: 'objects', group: 'world', rows: 'all', gone: true },
  { table: 'workspace_repositories', group: 'world', rows: 'new' },
  { table: 'workspace_access', group: 'world', rows: 'new', onlyWithNew: { column: 'workspace_id', table: 'workspaces' } },
  { table: 'workspace_copies', group: 'world', rows: 'all' },
  { table: 'thread_machines', group: 'world', rows: 'all' },
  { table: 'workspace_events', group: 'world', rows: 'new', where: since('at') },
  { table: 'runner_instances', group: 'world', rows: 'all', where: `stopped_at is null or ${since('stopped_at')}` },
  { table: 'runner_credentials', group: 'world', rows: 'all', where: since('created_at', 'used_at', 'revoked_at') },
  { table: 'runner_deliveries', group: 'world', rows: 'new', where: since('delivered_at') },
  { table: 'runner_heartbeats', group: 'world', rows: 'all', where: since('at') },
  { table: 'pull_requests', group: 'world', rows: 'all', where: `${since('changed_at', 'read_at', 'opened_at', 'closed_at')}` },
  // The threads of the doors, and the tasks: their work is on the disks of the workspaces, and whoever asked has read the answers
  { table: 'cowork_threads', group: 'world', rows: 'all' },
  { table: 'cowork_thread_messages', group: 'world', rows: 'all' },
  { table: 'cowork_thread_files', group: 'world', rows: 'new' },
  { table: 'cowork_thread_changes', group: 'world', rows: 'new' },
  { table: 'cowork_thread_callbacks', group: 'world', rows: 'all' },
  { table: 'cowork_thread_calls', group: 'world', rows: 'all' },
  { table: 'cowork_tasks', group: 'world', rows: 'all' },
  { table: 'cowork_task_starts', group: 'world', rows: 'changed' },
  { table: 'cowork_task_messages', group: 'world', rows: 'all' },
  { table: 'cowork_task_checks', group: 'world', rows: 'changed' },
  { table: 'cowork_chat_rooms', group: 'world', rows: 'all' },
  { table: 'cowork_chat_homes', group: 'world', rows: 'changed' },
  { table: 'cowork_chat_accounts', group: 'world', rows: 'changed' },
  { table: 'cowork_chat_conversations', group: 'world', rows: 'all' },
  { table: 'cowork_chat_messages', group: 'world', rows: 'all' },
  { table: 'cowork_chat_events', group: 'world', rows: 'new' },
  // Runtimes of agents, at customers and on our machines: each keeps its own record, and an order that it has done is not done again
  { table: 'studio_runtimes', group: 'world', rows: 'all' },
  { table: 'studio_hosted', group: 'world', rows: 'all' },
  { table: 'studio_hosted_domains', group: 'world', rows: 'all' },
  { table: 'studio_hosted_watch', group: 'world', rows: 'all' },
  { table: 'studio_trials', group: 'world', rows: 'all' },
  { table: 'studio_runtime_orders', group: 'world', rows: 'all', where: since('created_at', 'taken_at', 'ended_at') },
  // What ran by the clock, and what was sent
  { table: 'automations', group: 'world', rows: 'changed', columns: ['next_run_at', 'failure_streak', 'paused_reason'] },
  { table: 'automation_runs', group: 'world', rows: 'all', where: since('created_at', 'finished_at') },
  { table: 'data_schedules', group: 'world', rows: 'changed', columns: ['next_at'] },
  { table: 'email_outbox', group: 'world', rows: 'all', where: since('sent_at') },
  { table: 'push_messages', group: 'world', rows: 'changed' },
  { table: 'push_deliveries', group: 'world', rows: 'changed' },
  { table: 'jobs', group: 'world', rows: 'new', where: "created_at >= $1 and status not in ('done', 'dead')" },
  // A program that got no answer when the platform stopped asks again with the same key: what it had begun is taken above, and must not begin twice
  {
    table: 'idempotency_keys',
    group: 'world',
    rows: 'all',
    where: "created_at >= $1 and route_id in ('threads.start', 'threads.send', 'threads.answer', 'workspaces.create', 'tasks.messages.again', 'data.sendNow')",
  },
]

const MONEY: Rule[] = [
  { table: 'billing_customers', group: 'money', rows: 'all' },
  { table: 'billing_subscriptions', group: 'money', rows: 'all' },
  { table: 'billing_webhook_events', group: 'money', rows: 'all', where: since('received_at', 'processed_at') },
  { table: 'billing_usage_reports', group: 'money', rows: 'all', where: since('reported_at') },
  { table: 'org_plans', group: 'money', rows: 'changed' },
  { table: 'spend_entries', group: 'money', rows: 'all', where: since('recorded_at') },
  { table: 'spend_buckets', group: 'money', rows: 'all', where: "at >= $1::timestamptz - interval '2 days'" },
  { table: 'spend_purses', group: 'money', rows: 'all', where: `ended_at is null or ${since('ended_at')}` },
  { table: 'spend_places', group: 'money', rows: 'all' },
  { table: 'spend_notices', group: 'money', rows: 'new' },
  { table: 'spend_group_notices', group: 'money', rows: 'new' },
  { table: 'usage_events', group: 'money', rows: 'new', where: since('recorded_at') },
  { table: 'usage_daily', group: 'money', rows: 'all', where: since('updated_at') },
  { table: 'quota_notices', group: 'money', rows: 'all' },
]

const RECORD: Rule[] = [
  { table: 'audit_events', group: 'record', rows: 'all', where: since('occurred_at', 'sealed_at') },
  { table: 'audit_chain_heads', group: 'record', rows: 'all' },
  { table: 'audit_anchors', group: 'record', rows: 'new' },
]

/** In the order in which it is done. */
export const AFTER_RESTORE_RULES: readonly Rule[] = [...SWITCHES, ...KEYS, ...GIVEN_PEOPLE, ...TAKEN, ...RULES, ...WORLD, ...GIVEN_THINGS, ...MONEY, ...RECORD]

const READ_AGAIN = 'read again from where it comes from'
const SHORT = 'a sign-in or a pass of minutes: whoever needs one begins again'
const CONTENT = 'it lets nobody in: what it holds is what people wrote or saw, and goes back with the rest'

/** Tables that look as if they let somebody in, or hold a key, and that nothing is taken from: why. */
export const NOT_TAKEN: Readonly<Record<string, string>> = {
  audit_readers: CONTENT,
  benefit_people: CONTENT,
  browser_sign_in_offers: SHORT,
  company_source_people: READ_AGAIN,
  company_source_secrets: 'one value for an organisation for good, which only makes names unreadable',
  cowork_chat_installs: SHORT,
  data_people: CONTENT,
  demand_list_members: CONTENT,
  feedback_attachments: SHORT,
  hosted_code_files: READ_AGAIN,
  knowledge_list_readers: READ_AGAIN,
  knowledge_principal_members: READ_AGAIN,
  object_seals: 'the key of one file, which is made with it: a file of the lost hour is not in the copy',
  preview_guest_passes: SHORT,
  preview_passes: SHORT,
  rule_sample_people: CONTENT,
  spec_code_owner_people: READ_AGAIN,
  spec_review_passes: CONTENT,
  studio_improvements: CONTENT,
  studio_trial_passes: SHORT,
  studio_try_steps: CONTENT,
  tracker_people: READ_AGAIN,
}
