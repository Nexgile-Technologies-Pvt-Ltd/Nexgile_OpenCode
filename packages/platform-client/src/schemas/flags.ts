/**
 * Feature flags, kill switches and the beta waitlist (OPS-16).
 *
 * - `GET /api/v1/orgs/:orgId/flags` (`flags.org`, members only) and `GET /api/v1/me/flags` (`flags.me`, for pages
 *   outside an organisation) answer `{ flags: Record<FlagKey, boolean> }`, every flag evaluated for the caller. They
 *   never return rules, organisation lists or another organisation's values. The web app reads them to hide what is
 *   off; the server's own checks are the real control.
 * - `POST /api/v1/waitlist` (`waitlist.join`, public) stores a waitlist entry and always answers 202 with the same
 *   body, so it does not reveal who is listed.
 *
 * `FLAG_KEYS` is the starting set of OPS-16 step 4. The registry (apps/platform-api/src/flags/registry.ts) declares
 * each of them, and its test fails when the two lists differ; a feature issue adds its key to both.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Email, Id, noBidiControls } from './common.ts'

/** Every flag key the platform knows (decision D6: the `cloud.` and `specs.` prefixes; ADR 0033: `studio.`). */
export const FLAG_KEYS = [
  'cloud.signup',
  'cloud.beta_allowlist',
  'cloud.ai',
  'cloud.workspace.create',
  'cloud.cowork.direct',
  'cloud.findings',
  'cloud.weakness_search',
  'cloud.incident_agent',
  // SCN-6: attack tests against a running app the organisation owns
  'cloud.attack_tests',
  // SCN-7: new code is compared with public code before a pull request
  'cloud.public_code_check',
  'cloud.environments',
  // MCH-5: Docker and system packages in a workspace
  'cloud.containers',
  // MCH-8: phones for the apps that a workspace builds
  'cloud.phone_emulator',
  'cloud.runner.wake',
  'cloud.tasks.start',
  // AUT-1: something from outside starts a task of a Cowork workspace
  'cloud.task_starts',
  // DOR-7: a ticket that is assigned to the agent, or a comment that mentions it, gives it work
  'cloud.ticket_agents',
  // DOR-4: threads that people start and follow from a chat program
  'cloud.chat_programs',
  'cloud.browser_tool',
  'cloud.terminal',
  'cloud.signin',
  'cloud.code_graph',
  // WIS-1: the code index of the connected repositories on the platform
  'cloud.platform_code_index',
  'cloud.code_history',
  'cloud.azure_devops',
  'cloud.bitbucket',
  'cloud.git_relay',
  // PRQ-6: commits and pull requests in the person's name
  'cloud.person_commits',
  // PRQ-7: commits that a Git server calls verified
  'cloud.signed_commits',
  'cloud.own_machines',
  // MCH-10: the size with a graphics card in our own cloud
  'cloud.gpu_size',
  // EVR-3: dictation in the person's language, everywhere one writes
  'cloud.dictation_languages',
  // EVR-4: talk with the agent
  'cloud.voice_talk',
  // EVR-1: messages on phones and computers
  'cloud.push',
  // EVR-6: a hint for a first message that leaves out something important
  'cloud.prompt_hints',
  // CTL-1: budgets in money for a person and for the organisation
  'cloud.person_budgets',
  'cloud.adoption_numbers',
  // CTL-3: roles that an organisation puts together itself
  'cloud.own_roles',
  // MCH-13: short-lived sign-in to a cloud account
  'cloud.identity_tokens',
  // CTL-6: named sets of rules for repositories, groups, workspaces, automations and doors
  'cloud.rule_sets',
  // CTL-13: what people write, files and results are checked before they go to a model
  'cloud.message_rules',
  // CTL-14: which plugins an organisation allows, and the ones that it gives out
  'cloud.plugin_rules',
  // CLI-10: the settings of an organisation through the API
  'cloud.settings_api',
  // EVR-5: the app in other languages
  'cloud.languages',
  // CTL-7: sources that each person signs in to with their own account
  'cloud.personal_sign_ins',
  // CTL-8: secrets of one person in a shared workspace
  'cloud.personal_secrets',
  // SHW-9: a sign-in of the browser that holds for the whole organisation
  'cloud.org_sign_ins',
  'cloud.previews',
  // SHW-4: one chat shared with people of the organisation, to read or to work in
  'cloud.shared_chats',
  // CTL-5: each person sees the repositories that they may read at the Git host
  'cloud.repository_rights',
  // SHW-6: an open build of VS Code in the browser, for each person of a workspace
  'cloud.web_editor',
  // SHW-5: a page in the Browser panel changed by hand, for the agent to write into the code
  'cloud.page_edits',
  // SHW-7: suggestions while somebody types in the code editor
  'cloud.code_completion',
  'cloud.handoff',
  // CLI-7: a folder of a person's own computer, for that person's chats in the cloud
  'cloud.local_folder',
  // CLI-4: SSH into a workspace, and its ports, from a person's own computer
  'cloud.tunnels',
  // SHW-3: a creation with an address that others open without a workspace
  'cloud.published_creations',
  'cloud.private_network',
  // PRQ-4: the open pull requests, and a page that shows and explains one
  'cloud.pull_request_page',
  // WIS-3: a wiki for each repository that keeps itself up to date
  'cloud.repository_wiki',
  // WIS-4: databases and warehouses that a chat can ask
  'cloud.data_agent',
  // #2424: one meaning of the data of the whole organisation, and questions that go to several sources
  'cloud.company_map',
  'cloud.thread_machines',
  // AUT-7: a workstream with a goal that is a number, and regular work on it
  'cloud.workstream_goal',
  // WIS-7: a look through the notes of a memory: doubles, contradictions, what is gone
  'cloud.memory_tidy',
  // WIS-6: what a chat cost, what went well, and what to do better next time
  'cloud.look_back',
  // LST: a folder of a workspace as one .zip file
  'cloud.folder_download',
  // PRQ-10: a large change as a stack of pull requests, each on the branch of the one before
  'cloud.stacked_prs',
  // CTL-4: the addresses from which an organisation is reached
  'cloud.ip_list',
  // CTL-9: the data of an organisation under a key in its own cloud account
  'cloud.customer_keys',
  'specs.enabled',
  'specs.coediting',
  'specs.mcp',
  'specs.oauth_registration',
  'specs.agent_drafting',
  'specs.agent_chat',
  'specs.agent_writes',
  'specs.coding_agent_writes',
  'specs.agent_chat_references',
  'specs.agent_questions',
  'specs.agent_workflows',
  'specs.agent_test_cases',
  'specs.agent_extract_work_items',
  'specs.agent_work_item_changes',
  'specs.agent_wireframes',
  'specs.agent_chat_attachments',
  'specs.agent_chat_skills',
  'specs.skill_rules',
  'specs.agent_chat_sharing',
  'specs.agent_chat_models',
  'specs.agent_plan_first',
  'specs.agent_web_search',
  'specs.agent_helpers',
  'specs.open_repository',
  'specs.search_all_code',
  'specs.code_releases',
  'specs.agent_chat_queue',
  'specs.run_in_cloud',
  'specs.automations',
  'specs.pr_sync',
  'specs.repo_sync',
  'specs.code_index',
  'specs.knowledge',
  'specs.personal_data',
  'specs.knowledge_scans',
  'specs.knowledge_images',
  'specs.knowledge_old_files',
  'specs.knowledge_passwords',
  'specs.knowledge_long_files',
  'specs.knowledge_copies',
  'specs.knowledge_removals',
  'specs.knowledge_shared_sources',
  'specs.knowledge_states',
  'specs.knowledge_trust',
  'specs.knowledge_mail',
  'specs.knowledge_labels',
  'specs.knowledge_threads',
  'specs.arriving_meetings',
  'specs.restricted_sources',
  'specs.knowledge_left_out',
  'specs.knowledge_outline',
  'specs.knowledge_chapters',
  'specs.knowledge_passages',
  'specs.knowledge_owners',
  'specs.knowledge_validity',
  'specs.knowledge_withdrawals',
  'specs.knowledge_source_permissions',
  'specs.knowledge_company_readers',
  'specs.knowledge_connection_care',
  'specs.source_changes',
  'specs.source_coverage',
  'specs.knowledge_previews',
  'specs.knowledge_documents',
  'specs.knowledge_drawings',
  'specs.knowledge_folders',
  'specs.knowledge_sources',
  'specs.knowledge_sync',
  'specs.knowledge_text_only',
  'specs.knowledge_connections',
  'specs.trackers',
  'specs.tracker_sync',
  'specs.tracker_sending',
  'specs.tracker_comments',
  'specs.agent_tracker_items',
  'specs.figma_frames',
  'specs.connected_systems',
  'specs.config_tables',
  'specs.unused_code',
  'specs.job_plans',
  'specs.lost_programs',
  'specs.test_evidence',
  'specs.test_case_import',
  'specs.test_case_rules',
  'specs.publishing',
  'specs.published_edits',
  'specs.done_work_items',
  'specs.data_migration',
  'specs.theme_cases',
  'specs.agent_job_tools',
  'specs.agent_job_sources',
  'specs.feature_updates',
  'specs.rule_states',
  'specs.overlaps',
  'specs.impact',
  'specs.api_callers',
  'specs.hold_behavior',
  'specs.rule_evidence',
  'specs.rule_files',
  'specs.rule_certainty',
  'specs.rule_why',
  'specs.rule_checks',
  'specs.rule_decisions',
  'specs.oddities',
  'specs.new_code',
  'specs.release_fixes',
  'specs.urgent_fixes',
  'specs.project_requests',
  'specs.handover',
  'specs.deputies',
  'specs.programmes',
  'specs.areas',
  'specs.guests',
  'specs.project_guests',
  'specs.agent_job_guesses',
  'specs.drift_checks',
  'specs.drift_differences',
  'specs.code_drift',
  'specs.code_drift_offer',
  'specs.design_in_step',
  'specs.design_references',
  'specs.suggestion_answers',
  'specs.meeting_points',
  'specs.requirement_sources',
  'specs.open_points',
  'specs.change_requests',
  'specs.approval_steps',
  'specs.document_files',
  'specs.code_imports',
  'specs.code_uploads',
  'specs.test_data',
  'specs.drawings',
  'specs.one_page_summaries',
  'specs.contracts',
  'specs.returned_files',
  'specs.repository_templates',
  'specs.parity',
  'specs.transition',
  'specs.cutover',
  'specs.parity_runs',
  'specs.measurements',
  'specs.shared_requirements',
  'specs.platform_upgrades',
  'specs.signatures',
  'specs.feature_retirement',
  'specs.closing',
  'specs.product_merge',
  'specs.places',
  'specs.folders',
  'specs.terms',
  'specs.quality_targets',
  'specs.two_ways',
  'specs.missing_topics',
  'specs.scope',
  'specs.goals',
  'specs.variants',
  'specs.question_sets',
  'specs.past_versions',
  'specs.demands',
  'specs.contract_scope',
  'specs.controls',
  'specs.integration_sheets',
  'specs.architecture_standards',
  'specs.company_standards',
  'specs.knowledge_automations',
  'specs.feedback_form',
  'specs.feedback_button',
  'specs.feedback_alarms',
  'specs.feedback_told',
  'specs.feedback_agent',
  'specs.skill_learning',
  'specs.skills_library',
  'specs.releases',
  'specs.search_languages',
  'specs.knowledge_meaning',
  'specs.tests',
  'specs.tests_agent',
  'specs.security_findings',
  // CIX-5: copied libraries and generated files are not a repository's own code
  'specs.code_rules',
  'specs.code_areas',
  'specs.code_files',
  'specs.recovery_runs',
  'specs.feature_rechecks',
  'specs.product_forks',
  'specs.second_look',
  'specs.code_owners',
  'specs.compare_systems',
  'specs.expert_interviews',
  'specs.rule_tests',
  'specs.ai_features',
  'specs.old_specs',
  'specs.old_specs_from_code',
  'specs.code_sorts',
  'specs.rule_verdicts',
  'specs.rule_samples',
  'specs.old_system_files',
  'specs.word_changes',
  // #2219: the plan "Specs in full depth"
  'specs.full_depth',
  'specs.outside_actions',
  // NXT-2: several models answer one hard question and judge each other
  'specs.several_answers',
  // RPO-11: submodules and large files kept in Git LFS
  'specs.submodules',
  'specs.gitlab_code',
  'specs.gitlab_pushes',
  'specs.hosted_model',
  'specs.knowledge_relay',
  'specs.knowledge_connected_sources',
  'specs.knowledge_recordings',
  // CWK-1: a Cowork workspace knows the projects of its repositories by itself
  'specs.cowork_connected',
  // CWK-2: a run that builds a work item has six steps that everybody can follow
  'specs.run_steps',
  // CWK-3: a second agent checks what a run built
  'specs.run_check',
  // CWK-7: Recommended, Strong and Quick in place of the names of models
  'specs.model_words',
  // PRQ-1: pull requests are reviewed by themselves, in the repositories that an owner or admin chose
  'cloud.auto_review',
  // PRQ-9: small pull requests are approved by a rule of the organisation, once an owner opened its lock
  'cloud.auto_approve',
  'cloud.uploads',
  'cloud.email',
  'cloud.desktop_workspaces',
  // DOR-1: threads of Cowork that are started from outside the app
  'cloud.start_outside',
  'cloud.comment_commands',
  // CLI-1: the page with the terminal program, and its sign-in with a code
  'cloud.terminal_program',
  // MCH-7: a workspace's screen for programs that are no web page
  'cloud.desktop_screen',
  'cloud.side_services',
  // STU-1: the Studio area and every route of it, off until the owner opens it
  'studio.enabled',
  'studio.given_projects',
  // BAS-1: one for each epic of "Studio without gaps" (#1959, docs/agents/new-parts.md), off until the owner opens it
  'studio.gaps.cht',
  'studio.gaps.chn',
  'studio.gaps.kbs',
  'studio.gaps.dat',
  'studio.gaps.cnx',
  'studio.gaps.fil',
  'studio.gaps.mdl',
  'studio.gaps.saf',
  'studio.gaps.qua',
  'studio.gaps.obs',
  'studio.gaps.org',
  'studio.gaps.opn',
  'studio.gaps.flw',
  'studio.gaps.sbx',
  'studio.gaps.lib',
  'studio.gaps.mem',
  'studio.gaps.hst',
] as const

export type FlagKey = (typeof FLAG_KEYS)[number]

/**
 * The parts of Cowork that name groups of people: budgets, own roles, sets of rules and chats that are shared (CTL-15). The groups came with Studio; with one of
 * these on they are there without it too, on the page Groups under Settings.
 */
export const GROUP_FLAGS = ['cloud.person_budgets', 'cloud.own_roles', 'cloud.rule_sets', 'cloud.shared_chats'] as const satisfies readonly FlagKey[]

/** The groups of new parts of Studio that have a switch of their own, by the letters of their epic: `cnx` for `studio.gaps.cnx`. */
export type StudioGapsGroup = FlagKey extends infer Key ? (Key extends `studio.gaps.${infer Group}` ? Group : never) : never
export const STUDIO_GAPS_GROUPS: readonly StudioGapsGroup[] = FLAG_KEYS.flatMap((key) => (key.startsWith('studio.gaps.') ? [key.slice('studio.gaps.'.length) as StudioGapsGroup] : []))

/** A flag key: `cloud.`, `specs.` (D6) or `studio.` (ADR 0033), then lower-case segments joined by dots. */
export const FLAG_KEY_PATTERN = /^(cloud|specs|studio)(\.[a-z][a-z0-9_]*)+$/

export function isFlagKey(value: unknown): value is FlagKey {
  return typeof value === 'string' && (FLAG_KEYS as readonly string[]).includes(value)
}

/**
 * A key as an answer carries it, of any product: a tab that is open while a new product's first flag ships knows neither
 * the key nor its prefix, and one key it cannot read would cost it the whole answer.
 */
const AnsweredFlagKey = z.string().max(100).regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/)

/**
 * The flags evaluated for the caller. A record rather than a fixed object, so a web build older than the server
 * still reads the answer when a feature issue adds a key; a key the answer lacks counts as on (the server refuses
 * what is off anyway).
 */
export const FlagsResponse = z.strictObject({
  flags: z.record(AnsweredFlagKey, z.boolean()),
})

export const OrgFlagsParams = z.strictObject({ orgId: Id })

/**
 * A waitlist entry. `email` is a valid address of at most 254 characters; `name` and `company` at most 200
 * characters; `useCase` at most 2,000. Anything else answers 400 `validation_failed` and stores nothing.
 */
export const WaitlistBody = z.strictObject({
  email: Email,
  name: z.string().trim().min(1).max(200).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).optional(),
  company: z.string().trim().min(1).max(200).optional(),
  useCase: z.string().trim().min(1).max(2000).optional(),
})

/** The longest value of each waitlist field, for the form's `maxLength` (the schema above is the check). */
export const WAITLIST_LIMITS = { email: 254, name: 200, company: 200, useCase: 2000 } as const

/** The same answer for a new entry and for an address already listed. */
export const WaitlistResponse = z.strictObject({
  status: z.literal('received'),
})

export type FlagsAnswer = z.infer<typeof FlagsResponse>
export type WaitlistEntryInput = z.input<typeof WaitlistBody>

export const FLAGS_ROUTES = {
  'flags.org': defineRoute({
    id: 'flags.org',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/flags',
    params: OrgFlagsParams,
    response: FlagsResponse,
    auth: 'session',
    scope: 'org',
  }),
  'flags.me': defineRoute({
    id: 'flags.me',
    method: 'GET',
    path: '/api/v1/me/flags',
    response: FlagsResponse,
    auth: 'session',
    scope: 'user',
  }),
  'waitlist.join': defineRoute({
    id: 'waitlist.join',
    method: 'POST',
    path: '/api/v1/waitlist',
    body: WaitlistBody,
    response: WaitlistResponse,
    status: 202,
    auth: 'public',
    scope: 'none',
    idempotency: { refuse: 'a public route has no caller to keep a stored answer for; the same entry sent again gets the same 202' },
    maxBodyBytes: 16 * 1024,
  }),
} as const
