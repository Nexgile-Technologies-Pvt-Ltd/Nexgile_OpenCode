/**
 * The specs schemas and routes (SPC-01): what a body accepts and refuses before the server sees it, and the typed
 * client's checks at compile time (`client.call('specs.projects.create', …)` with a wrong body does not compile).
 */
import { describe, expect, test } from 'bun:test'
import {
  GUEST_ROUTES,
  CopySpecProjectBody,
  PROJECT_COPY_PARTS,
  ProjectCopy,
  ConnectRepositoryCreationBody,
  ConnectSpecRepositoryBody,
  createPlatformClient,
  HANDOFF_ROUTES,
  CreateSpecBody,
  CreateSpecProjectBody,
  ROUTES,
  SPEC_PROJECT_KEY_PATTERN,
  SPECS_ACTIONS,
  SPECS_APPROVAL_ROUTES,
  SPECS_APPROVAL_TEMPLATE_ROUTES,
  SPECS_CHECKS_ROUTES,
  SPECS_COLLAB_ROUTES,
  SPECS_DESIGN_DOCS_ROUTES,
  SPECS_PROJECT_DOCS_ROUTES,
  SPECS_SKILLS_ROUTES,
  SPECS_DEPUTY_ROUTES,
  SPECS_PROJECT_REQUEST_ROUTES,
  SPECS_PROGRAMME_RELEASE_ROUTES,
  SPECS_AREA_ROUTES,
  SPECS_PROGRAMME_ROUTES,
  SPECS_PRS_ROUTES,
  SPECS_VIEW_ROUTES,
  SPECS_ATTACHMENT_ROUTES,
  SPECS_ROLES,
  SPECS_COMMENTS_ROUTES,
  SPECS_OFFER_ROUTES,
  SPECS_COMMENT_CHECK_ROUTES,
  SPECS_FEATURE_DESIGN_ROUTES,
  SPECS_ROOM_ROUTES,
  SPECS_PAGE_ALERT_ROUTES,
  SPECS_REVIEW_WALK_ROUTES,
  SPECS_FEEDBACK_ALARM_ROUTES,
  SPECS_FEEDBACK_MAIL_ROUTES,
  SPECS_SOURCE_QUESTIONS_ROUTES,
  SPECS_SOURCES_ROUTES,
  SPECS_SUGGESTIONS_ROUTES,
  SPECS_AGENT_JOB_ROUTES,
  SPECS_WORK_ITEM_ROUTES,
  SPECS_NEW_CODE_ROUTES,
  SPECS_RELEASE_FIXES_ROUTES,
  SPECS_DIFFERENCE_ROUTES,
  SPECS_URGENT_FIX_ROUTES,
  SPECS_VERSIONS_ROUTES,
  SPECS_REPO_ROUTES,
  SPECS_STATUS_PROPOSAL_ROUTES,
  SPECS_DRIFT_ROUTES,
  KNOWLEDGE_CONNECTION_ROUTES,
  KNOWLEDGE_PRIVATE_ROUTES, KNOWLEDGE_TREE_ROUTES,
  KNOWLEDGE_REMOVAL_ROUTES,
  KNOWLEDGE_MAIL_ROUTES,
  KNOWLEDGE_THREAD_ROUTES,
  KNOWLEDGE_LABEL_ROUTES,
  KNOWLEDGE_SHARED_ROUTES,
  SPECS_RESTRICTED_ROUTES,
  SPECS_KNOWLEDGE_ROUTES,
  SPECS_FEEDBACK_ROUTES,
  SPECS_AGENT_CHAT_ROUTES,
  SPECS_AUTOMATION_NOTE_ROUTES,
  SPECS_SKILL_PROPOSAL_ROUTES,
  SPECS_PAGE_TAKE_ROUTES,
  SPECS_SENT_PAGE_ROUTES,
  SPECS_PAGES_TO_TAKE_ROUTES,
  SPECS_VALUE_CHANGE_ROUTES,
  SPECS_AUTOMATION_OFFER_ROUTES,
  WORKSPACE_LINE_ROUTES,
  SPECS_PAGE_DEPTH_ROUTES,
  SPECS_ONE_PAGE_ROUTES,
  SPECS_MAP_FEATURE_ROUTES,
  SPECS_DEPTH_ROUTES,
  SPECS_SEVERAL_ANSWERS_ROUTES,
  SPECS_OUTSIDE_ACTION_ROUTES,
  SPECS_AUTOMATION_OVERVIEW_ROUTES,
  SPECS_AUTOMATIONS_ROUTES,
  SPECS_SEARCH_EVERYWHERE_ROUTES,
  SPECS_SEARCH_ROUTES,
  SPECS_TEMPLATE_ROUTES,
  SPECS_PARITY_ROUTES,
  SPECS_TRANSITION_ROUTES,
  SPECS_CUTOVER_ROUTES,
  SPECS_RECOVERY_ROUTES,
  SPECS_FLAG_ROUTES,
  SPECS_RECOVERY_TREE_ROUTES,
  SPECS_RECOVERY_REPORT_ROUTES,
  SPECS_RECOVERY_WORK_ROUTES,
  SPECS_CLOSING_ROUTES,
  SPECS_RETIREMENT_ROUTES,
  SPECS_PRODUCT_MERGE_ROUTES,
  SPECS_LOST_PROGRAM_ROUTES,
  KNOWLEDGE_MEETING_ROUTES,
  SPECS_MEETINGS_ROUTES,
  SPECS_MEASUREMENT_ROUTES,
  SPECS_RESULT_ROUTES,
  SPECS_PLATFORM_ROUTES,
  SPECS_PARITY_RUN_ROUTES,
  SPECS_COMPARISON_ROUTES,
  SPECS_RECHECK_ROUTES,
  SPECS_OLD_SPECS_ROUTES,
  SPECS_FORK_ROUTES,
  SPECS_PLACE_ROUTES,
  SPECS_REPOSITORY_TEMPLATE_ROUTES,
  SPECS_MAP_WORD_ROUTES,
  SPECS_TERM_ROUTES,
  SPECS_QUALITY_ROUTES,
  SPECS_CODE_IMPORT_ROUTES,
  SPECS_CODE_OWNER_ROUTES,
  SPECS_CODE_SORTS_ROUTES, SPECS_PAST_WORK_ROUTES, SPECS_RULE_REASONS_ROUTES,
  SPECS_OLD_SYSTEM_ROUTES,
  SPECS_RULE_SAMPLE_ROUTES,
  SPECS_WORD_CHANGE_ROUTES,
  SPECS_OLD_SYSTEM_FILE_ROUTES,
  SPECS_RULE_VERDICT_ROUTES,
  SPECS_CODE_USES_ROUTES,
  SPECS_CONTROL_ROUTES,
  SPECS_DEMAND_ROUTES,
  SPECS_TOPIC_ROUTES,
  SPECS_REQUIREMENT_CASE_ROUTES,
  SPECS_VARIANT_ROUTES,
  SPECS_GOALS_ROUTES,
  SPECS_SCOPE_ROUTES,
  SPECS_QUESTION_SET_ROUTES,
  SPECS_DOCUMENT_FILE_ROUTES,
  SPECS_RETURNED_FILE_ROUTES,
  SPECS_SHARED_REQUIREMENT_ROUTES,
  SPECS_SIGNATURE_ROUTES,
  SPECS_SHARE_ROUTES,
  SPECS_MIGRATION_ROUTES,
  SpecRepositoryRoot,
  SpecWorkflow,
  UpdateSpecProjectBody,
  SPECS_RELEASES_ROUTES,
  SPECS_TESTS_ROUTES,
  SPECS_LINE_TEST_ROUTES,
  SPECS_DRAWING_ROUTES,
  SPECS_SUMMARY_ROUTES,
  MODEL_WORDS_ROUTES,
  SPECS_HOME_ROUTES,
  SPECS_WORKFLOW_ROUTES,
  SPECS_FEATURE_ROUTES,
  SPECS_CONFIG_TABLE_ROUTES,
  SPECS_UNUSED_CODE_ROUTES,
  SPECS_FIGMA_ROUTES,
  SPECS_CONNECTION_ROUTES,
  SPECS_DESIGN_MAP_ROUTES,
  SPECS_CONTENTS_ROUTES,
  SPECS_SYSTEMS_ROUTES,
  SPECS_PUBLISHING_ROUTES,
  SPECS_API_CALLER_ROUTES,
  SPECS_CONTRACT_ROUTES,
  SPECS_FINDING_ROUTES,
  SPECS_FEATURE_RULE_ROUTES,
  CODE_REPOSITORIES_ROUTES,
  SPECS_RULE_ID_ROUTES,
  SPECS_RULE_CHECK_ROUTES,
  SPECS_OPEN_POINT_ROUTES,
  SPECS_IMPACT_ROUTES,
  SPECS_RULE_WHY_ROUTES,
  SPECS_SECOND_LOOK_ROUTES,
  SPECS_EXPERT_INTERVIEWS_ROUTES,
  SPECS_RULE_TESTS_ROUTES,
  SPECS_AI_TEST_ROUTES,
  SPECS_OVERLAP_ROUTES,
  SPECS_CHANGE_REQUEST_ROUTES,
  SPECS_THEME_CASES_ROUTES,
  SPECS_FEEDBACK_SENDER_ROUTES,
  SPECS_THEME_VERDICT_ROUTES,
  SPECS_THEME_ANSWER_ROUTES,
  SPECS_TRACKER_ROUTES,
  SPECS_TRACKER_SENDING_ROUTES,
  SPECS_TRACKER_SYNC_ROUTES,
  SPECS_TICKET_FIELDS_ROUTES,
  SPECS_TICKET_LEVELS_ROUTES,
  SPECS_STANDARDS_ROUTES,
  SPECS_PAST_VERSION_ROUTES,
  type PlatformClient,
} from '@nexgile/platform-client'
import { mockFetch } from './helpers.ts'
import { SPECS_PROGRAM_WORK_ROUTES } from '../src/schemas/specs-program-work.ts'
import { SPEC_AGENT_WORKFLOWS } from '../src/schemas/specs-workflows.ts'
import { SPEC_WORKFLOW_VIEW_NAMES, SpecWorkflowView } from '../src/schemas/specs-workflow-view.ts'

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'

describe('specs routes', () => {
  test('GRN-1.3: the workflow view names the same workflows as the run state, and holds the step only', () => {
    expect([...SPEC_WORKFLOW_VIEW_NAMES]).toEqual([...SPEC_AGENT_WORKFLOWS])
    const at = '2026-12-19T10:05:00.000Z'
    expect(SpecWorkflowView.parse({ run: { step: 'design', updatedAt: at }, offer: true })).toEqual({ run: { step: 'design', updatedAt: at }, offer: true })
    expect(SpecWorkflowView.safeParse({ run: { step: 'design', updatedAt: at, state: { features: [] } }, offer: false }).success).toBe(false)
    expect(SpecWorkflowView.safeParse({ run: { step: '', updatedAt: at }, offer: false }).success).toBe(false)
  })

  test('30 routes, ids specs.<area>.<verb>, all organisation routes of a session', () => {
    // SPC-01's routes; later issues add theirs in their own schema files (specs-collab.ts: SPC-02, specs-suggestions.ts:
    // SPC-04, specs-comments.ts: SPC-05, specs-project-docs.ts and specs-checks.ts: SPC-08, specs-agent-jobs.ts: SAG-01, specs-approvals.ts: SPC-07, specs-approval-templates.ts: SGN-1, specs-document-files.ts and specs-returned-files.ts: SGN-3, specs-comment-checks.ts: RVW-6, specs-feature-designs.ts: MAP-4, specs-page-alerts.ts: PGE-6,
    // specs-work-items.ts: SPC-10, specs-versions.ts: SPC-06, specs-repo.ts: SPC-13, specs-prs.ts: SPC-12, specs-views.ts: SPC-11, handoff.ts: HND-02,
    // specs-status-proposals.ts: SAG-08, specs-drift.ts: SAG-06, specs-differences.ts: DFT-1, specs-attachments.ts: SPC-17, specs-knowledge.ts: SAG-02,
    // specs-summaries.ts: PGE-7, specs-past-work.ts: PAS-1, specs-value-changes.ts: SOU-3, specs-several-answers.ts: NXT-2, specs-outside-actions.ts: NXT-1, specs-flags.ts: SOU-2, model-words.ts: CWK-7, specs-drawings.ts: KNW-5, specs-meetings.ts: KNW-4, knowledge-meetings.ts: KNW-6, specs-feedback.ts: SAG-05, specs-feedback-alarms.ts: BTN-4, specs-feedback-mail.ts: BTN-3, specs-design-docs.ts: SPC-09, specs-agent-chat.ts: SAG-09, specs-automations.ts: SAG-04, specs-automation-notes.ts: LRN-3, specs-skill-proposals.ts: LRN-4, specs-automation-overview.ts: LRN-1, specs-automation-offers.ts: SWI-1, workspace-line.ts: TIM-4, specs-page-depth.ts: EAS-1, specs-depth.ts: DPH-5,
    // specs-search.ts: SPC-14, specs-search-everywhere.ts: EAS-5, specs-connections.ts: LNK-1, specs-rule-ids.ts: RUL-1, specs-lost-programs.ts: DBR-10, specs-impact.ts: IMP-1, specs-rule-checks.ts: RUL-3, specs-templates.ts: DOC-5, specs-terms.ts: DSI-4, specs-figma.ts: DSI-5, specs-publishing.ts: SRC-17, specs-quality.ts: SCP-5, specs-demands.ts: SCP-1, specs-topics.ts: SCP-12, specs-requirement-cases.ts: DPH-3, specs-scope.ts: SCP-11, specs-goals.ts: SCP-14, specs-variants.ts: SCP-10, specs-question-sets.ts: SCP-6, specs-controls.ts: SCP-7, specs-shares.ts: EDT-7, specs-migration.ts: RPL-2, specs-parity-runs.ts: RPL-6, specs-platform-upgrades.ts: IMP-9, specs-closing.ts: RPL-9, specs-retirement.ts: IMP-11, specs-product-merges.ts: RPL-8, specs-places.ts: RPL-7, specs-tests.ts: TST-1, specs-line-tests.ts: WRK-3, specs-ai-tests.ts: DSI-7; specs-skills.ts: SSK-1; specs-features.ts: DOC-1; specs-room.ts: BIG-1; specs-home.ts: ACC-3; specs-workflow-view.ts: GRN-1.3; specs-sources.ts: TRC-1; specs-open-points.ts: REG-1; specs-change-requests.ts: SCP-3; specs-findings.ts: IMP-10; specs-feature-rules.ts: IMP-3; specs-contracts.ts: DSI-1; specs-api-callers.ts: IMP-4; specs-theme-cases.ts: SCP-8; specs-theme-verdicts.ts: FDB-1; specs-theme-answers.ts: FDB-2; specs-standards.ts: DSI-2; specs-urgent-fixes.ts: IMP-5; specs-past-versions.ts: JSY-5; specs-code-imports.ts: DBR-1.2; specs-code-uses.ts: DBR-4; specs-code-repositories.ts: RPO-5; specs-new-code.ts: RPO-8; specs-release-fixes.ts: RPO-14; specs-project-requests.ts: SGN-5; specs-deputies.ts: SGN-8; guests.ts: SGN-2; specs-trackers.ts: JSY-1; specs-tracker-sync.ts and specs-tracker-sending.ts: JSY-2; knowledge-connections.ts: SRC-2). SPJ-2 adds restore and the archived list to SPC-01's file,, specs-overlaps.ts: IMP-6, specs-contents.ts: DOC-7
    // SPJ-1 copy, the copy record, the rest of a copy that stopped and that it is good as it is (CPY). specs-program-work.ts: what a program changed on work items, and taking it back.
    const later = { ...SPECS_MAP_WORD_ROUTES, ...SPECS_SEARCH_EVERYWHERE_ROUTES, ...SPECS_PAGE_TAKE_ROUTES, ...SPECS_SENT_PAGE_ROUTES, ...SPECS_PAGES_TO_TAKE_ROUTES, ...WORKSPACE_LINE_ROUTES, ...SPECS_PAGE_DEPTH_ROUTES, ...SPECS_ONE_PAGE_ROUTES, ...SPECS_MAP_FEATURE_ROUTES, ...SPECS_DEPTH_ROUTES, ...SPECS_SEVERAL_ANSWERS_ROUTES, ...SPECS_OUTSIDE_ACTION_ROUTES, ...SPECS_RULE_REASONS_ROUTES, ...SPECS_VALUE_CHANGE_ROUTES, ...SPECS_FLAG_ROUTES, ...SPECS_AUTOMATION_OFFER_ROUTES, ...SPECS_REQUIREMENT_CASE_ROUTES, ...SPECS_PROGRAM_WORK_ROUTES, ...SPECS_SUMMARY_ROUTES, ...SPECS_OLD_SYSTEM_FILE_ROUTES, ...MODEL_WORDS_ROUTES, ...SPECS_DRAWING_ROUTES, ...SPECS_MEETINGS_ROUTES, ...KNOWLEDGE_MEETING_ROUTES, ...SPECS_FEEDBACK_ALARM_ROUTES, ...SPECS_FEEDBACK_MAIL_ROUTES, ...SPECS_COMMENT_CHECK_ROUTES, ...SPECS_FEATURE_DESIGN_ROUTES, ...SPECS_ROOM_ROUTES, ...SPECS_PAGE_ALERT_ROUTES, ...SPECS_REVIEW_WALK_ROUTES, ...SPECS_RULE_VERDICT_ROUTES, ...SPECS_RULE_SAMPLE_ROUTES, ...SPECS_WORD_CHANGE_ROUTES, ...SPECS_OLD_SYSTEM_ROUTES, ...KNOWLEDGE_PRIVATE_ROUTES, ...KNOWLEDGE_TREE_ROUTES, ...SPECS_CONNECTION_ROUTES, ...SPECS_SKILL_PROPOSAL_ROUTES, ...SPECS_DESIGN_MAP_ROUTES, ...SPECS_CODE_SORTS_ROUTES, ...SPECS_PAST_WORK_ROUTES, ...SPECS_DIFFERENCE_ROUTES, ...SPECS_THEME_VERDICT_ROUTES, ...SPECS_THEME_ANSWER_ROUTES, ...SPECS_CONTENTS_ROUTES, ...SPECS_SYSTEMS_ROUTES, ...SPECS_RESTRICTED_ROUTES, ...KNOWLEDGE_THREAD_ROUTES, ...KNOWLEDGE_LABEL_ROUTES, ...KNOWLEDGE_MAIL_ROUTES, ...SPECS_GOALS_ROUTES, ...SPECS_VARIANT_ROUTES, ...KNOWLEDGE_SHARED_ROUTES, ...SPECS_QUESTION_SET_ROUTES, ...SPECS_AREA_ROUTES, ...SPECS_LOST_PROGRAM_ROUTES, ...SPECS_FIGMA_ROUTES, ...SPECS_PUBLISHING_ROUTES, ...SPECS_MEASUREMENT_ROUTES, ...SPECS_RESULT_ROUTES, ...SPECS_PLATFORM_ROUTES, ...SPECS_SHARED_REQUIREMENT_ROUTES, ...SPECS_SIGNATURE_ROUTES, ...SPECS_CLOSING_ROUTES, ...SPECS_RETIREMENT_ROUTES, ...SPECS_PRODUCT_MERGE_ROUTES, ...SPECS_IMPACT_ROUTES, ...SPECS_RECOVERY_ROUTES, ...SPECS_RECOVERY_TREE_ROUTES, ...SPECS_RECOVERY_REPORT_ROUTES, ...SPECS_RECOVERY_WORK_ROUTES, ...SPECS_OLD_SPECS_ROUTES, ...SPECS_RULE_TESTS_ROUTES, ...SPECS_AI_TEST_ROUTES, ...SPECS_EXPERT_INTERVIEWS_ROUTES, ...SPECS_RELEASE_FIXES_ROUTES, ...SPECS_SECOND_LOOK_ROUTES, ...SPECS_CODE_OWNER_ROUTES, ...SPECS_COMPARISON_ROUTES, ...SPECS_RECHECK_ROUTES, ...SPECS_FORK_ROUTES, ...SPECS_RULE_ID_ROUTES, ...SPECS_CONTROL_ROUTES, ...SPECS_RULE_CHECK_ROUTES, ...SPECS_RULE_WHY_ROUTES, ...CODE_REPOSITORIES_ROUTES, ...SPECS_COLLAB_ROUTES, ...SPECS_APPROVAL_TEMPLATE_ROUTES, ...SPECS_DOCUMENT_FILE_ROUTES, ...SPECS_RETURNED_FILE_ROUTES, ...SPECS_SUGGESTIONS_ROUTES, ...SPECS_SOURCES_ROUTES, ...SPECS_SOURCE_QUESTIONS_ROUTES, ...SPECS_OPEN_POINT_ROUTES, ...SPECS_CHANGE_REQUEST_ROUTES, ...SPECS_COMMENTS_ROUTES, ...SPECS_OFFER_ROUTES, ...SPECS_PROJECT_DOCS_ROUTES, ...SPECS_DESIGN_DOCS_ROUTES, ...SPECS_SKILLS_ROUTES, ...SPECS_FEATURE_ROUTES, ...SPECS_FEATURE_RULE_ROUTES, ...SPECS_CONTRACT_ROUTES, ...SPECS_API_CALLER_ROUTES,...SPECS_URGENT_FIX_ROUTES, ...SPECS_NEW_CODE_ROUTES, ...SPECS_PROJECT_REQUEST_ROUTES, ...SPECS_DEPUTY_ROUTES, ...SPECS_PROGRAMME_ROUTES, ...GUEST_ROUTES, ...SPECS_CHECKS_ROUTES, ...SPECS_AGENT_JOB_ROUTES, ...SPECS_APPROVAL_ROUTES, ...SPECS_WORK_ITEM_ROUTES, ...SPECS_VERSIONS_ROUTES, ...SPECS_REPO_ROUTES, ...SPECS_PRS_ROUTES, ...SPECS_VIEW_ROUTES, ...HANDOFF_ROUTES, ...SPECS_STATUS_PROPOSAL_ROUTES, ...SPECS_DRIFT_ROUTES, ...SPECS_ATTACHMENT_ROUTES, ...SPECS_KNOWLEDGE_ROUTES, ...KNOWLEDGE_CONNECTION_ROUTES, ...SPECS_FEEDBACK_ROUTES, ...SPECS_AGENT_CHAT_ROUTES, ...SPECS_AUTOMATIONS_ROUTES, ...SPECS_AUTOMATION_NOTE_ROUTES, ...SPECS_AUTOMATION_OVERVIEW_ROUTES, ...SPECS_SEARCH_ROUTES, ...SPECS_TEMPLATE_ROUTES, ...SPECS_TERM_ROUTES, ...SPECS_QUALITY_ROUTES, ...SPECS_DEMAND_ROUTES, ...SPECS_TOPIC_ROUTES, ...SPECS_SCOPE_ROUTES, ...SPECS_SHARE_ROUTES, ...SPECS_MIGRATION_ROUTES, ...SPECS_TESTS_ROUTES, ...SPECS_LINE_TEST_ROUTES, ...SPECS_RELEASES_ROUTES, ...SPECS_HOME_ROUTES, ...SPECS_WORKFLOW_ROUTES, ...SPECS_FINDING_ROUTES, ...SPECS_THEME_CASES_ROUTES, ...SPECS_STANDARDS_ROUTES, ...SPECS_PARITY_ROUTES, ...SPECS_REPOSITORY_TEMPLATE_ROUTES, ...SPECS_PAST_VERSION_ROUTES, ...SPECS_CODE_IMPORT_ROUTES, ...SPECS_CODE_USES_ROUTES, ...SPECS_CONFIG_TABLE_ROUTES, ...SPECS_UNUSED_CODE_ROUTES, ...SPECS_TRACKER_ROUTES, ...SPECS_TRANSITION_ROUTES, ...SPECS_TRACKER_SYNC_ROUTES, ...SPECS_TICKET_LEVELS_ROUTES, ...SPECS_TICKET_FIELDS_ROUTES, ...SPECS_OVERLAP_ROUTES, ...SPECS_CUTOVER_ROUTES, ...SPECS_TRACKER_SENDING_ROUTES, ...KNOWLEDGE_REMOVAL_ROUTES, ...SPECS_PARITY_RUN_ROUTES, ...SPECS_PLACE_ROUTES, ...SPECS_PROGRAMME_RELEASE_ROUTES, ...SPECS_FEEDBACK_SENDER_ROUTES }
    const specs = Object.values(ROUTES).filter((r) => r.id.startsWith('specs.') && !(r.id in later))
    expect(specs).toHaveLength(30)
    for (const r of specs) {
      expect({ id: r.id, scope: r.scope, auth: r.auth, org: r.path.startsWith('/api/v1/orgs/:orgId/') }).toEqual({ id: r.id, scope: 'org', auth: 'session', org: true })
      expect(r.id).toMatch(/^specs\.[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/)
    }
  })

  test('roles and actions are the matrix lists of SPC-01 step 3', () => {
    expect(SPECS_ROLES).toEqual(['owner', 'admin', 'editor', 'commenter', 'viewer'])
    expect(SPECS_ACTIONS).toHaveLength(21)
    expect(SPEC_PROJECT_KEY_PATTERN.test('NEX')).toBe(true)
    for (const bad of ['N', 'nex', 'NEXGILE', '1NE']) expect(SPEC_PROJECT_KEY_PATTERN.test(bad)).toBe(false)
  })
})

describe('SPJ-1 copy project', () => {
  const body = { name: 'Checkout copy', key: 'NC2', visibility: 'private' as const }
  test('one to ten parts, each named once, from the list; the rest as New project', () => {
    expect(PROJECT_COPY_PARTS).toEqual(['product', 'steering', 'design', 'folders', 'features', 'skills', 'templates', 'terms', 'labels', 'phases', 'settings', 'automations'])
    expect(CopySpecProjectBody.parse({ ...body, name: '  Checkout copy ', parts: ['labels'] })).toEqual({ ...body, parts: ['labels'] })
    expect(CopySpecProjectBody.safeParse({ ...body, parts: [...PROJECT_COPY_PARTS] }).success).toBe(true)
    for (const parts of [[], ['labels', 'labels'], ['specs'], ['members'], ['work_items'], 'labels', [...PROJECT_COPY_PARTS, 'labels']]) {
      expect({ parts, ok: CopySpecProjectBody.safeParse({ ...body, parts }).success }).toEqual({ parts, ok: false })
    }
    expect(CopySpecProjectBody.safeParse({ ...body }).success).toBe(false)
    // nothing else is taken (members, specs or a repository cannot be asked for by another name)
    expect(CopySpecProjectBody.safeParse({ ...body, parts: ['labels'], members: true }).success).toBe(false)
    expect(CopySpecProjectBody.safeParse({ ...body, name: 'x'.repeat(121), parts: ['labels'] }).success).toBe(false)
    expect(CopySpecProjectBody.safeParse({ ...body, description: null, parts: ['labels'] }).success).toBe(true)
  })

  test('the record: a failed copy names its part and code, counts per part', () => {
    const at = '2026-12-19T10:00:00.000Z'
    const id = '00000000-0000-4000-8000-000000000001'
    const record = { id, sourceProjectId: id, projectId: id, parts: ['product'], done: [], status: 'failed', failedPart: 'product', error: 'limit_reached', counts: [], createdBy: null, createdAt: at, updatedAt: at }
    expect(ProjectCopy.safeParse(record).success).toBe(true)
    expect(ProjectCopy.safeParse({ ...record, status: 'stopped' }).success).toBe(false)
    expect(ProjectCopy.safeParse({ ...record, counts: [{ part: 'automations', copied: 1, skipped: -1 }] }).success).toBe(false)
    expect(ProjectCopy.safeParse({ ...record, error: 'x'.repeat(65) }).success).toBe(false)
  })
})

describe('specs bodies', () => {
  test('names are trimmed, at most 120 characters, without control characters; any key text is left to the server (422)', () => {
    expect(CreateSpecProjectBody.parse({ name: '  Checkout  ', key: 'chk', visibility: 'private' })).toEqual({ name: 'Checkout', key: 'chk', visibility: 'private' })
    for (const name of ['', '   ', 'x'.repeat(121), 'a\u0000b', 'tab\tname', 'line\nbreak', 'del\u007f']) {
      expect({ name, ok: CreateSpecProjectBody.safeParse({ name, key: 'NEX', visibility: 'private' }).success }).toEqual({ name, ok: false })
    }
    expect(CreateSpecProjectBody.safeParse({ name: 'x'.repeat(120), key: 'NEX', visibility: 'private' }).success).toBe(true)
    expect(CreateSpecProjectBody.safeParse({ name: 'A', key: 'NEX', visibility: 'private', extra: 1 }).success).toBe(false)
    expect(CreateSpecProjectBody.safeParse({ name: 'A', key: 'NEX', visibility: 'public' }).success).toBe(false)
  })

  test('descriptions keep line breaks and tabs, refuse other control characters, and may be cleared with null', () => {
    expect(UpdateSpecProjectBody.parse({ description: 'One\nTwo\r\n\tThree' })).toEqual({ description: 'One\nTwo\r\n\tThree' })
    expect(UpdateSpecProjectBody.parse({ description: null })).toEqual({ description: null })
    expect(UpdateSpecProjectBody.safeParse({ description: 'bell\u0007' }).success).toBe(false)
    expect(UpdateSpecProjectBody.safeParse({ description: 'x'.repeat(2001) }).success).toBe(false)
  })

  test('repository roots are relative POSIX paths without "..", "." or ".git" segments, at most 200 characters, and not where a host keeps its own files', () => {
    for (const ok of ['.nexgile/specs', 'docs/specs', 'a', 'a/b-c/d_e.f', 'docs/.github/specs', '.github-specs', '规格/老系统', 'مواصفات', 'spécs/über', 'x'.repeat(200)]) {
      expect({ ok, valid: SpecRepositoryRoot.safeParse(ok).success }).toEqual({ ok, valid: true })
    }
    for (const bad of ['../x', '/etc', 'a/.git/b', '.git', 'a/.GIT', 'a/..', '..', '.', 'a/./b', 'a//b', 'x/', 'a\\b', 'a b', '规格 老', '规格/../x', '规\u202e格', '', 'x'.repeat(201), '.github', '.github/specs', '.GitLab/specs']) {
      expect({ bad, valid: SpecRepositoryRoot.safeParse(bad).success }).toEqual({ bad, valid: false })
    }
    expect(ConnectSpecRepositoryBody.safeParse({ gitRepositoryId: PROJECT, steeringRoot: '../up' }).success).toBe(false)
  })

  test('the steering folder is not the specs folder and does not lie in it, also when one of them is the default', () => {
    const roots = (body: object) => [ConnectSpecRepositoryBody.safeParse({ gitRepositoryId: PROJECT, ...body }).success, ConnectRepositoryCreationBody.safeParse(body).success]
    for (const ok of [{}, { specsRoot: 'docs/specs', steeringRoot: 'docs' }, { specsRoot: 'docs', steeringRoot: 'docs-steering' }, { specsRoot: '.nexgile/specs/web' }]) expect({ ok, valid: roots(ok) }).toEqual({ ok, valid: [true, true] })
    for (const bad of [{ specsRoot: 'docs', steeringRoot: 'docs' }, { specsRoot: 'docs', steeringRoot: 'docs/steering' }, { specsRoot: '.nexgile' }, { steeringRoot: '.nexgile/specs' }]) expect({ bad, valid: roots(bad) }).toEqual({ bad, valid: [false, false] })
  })

  test('a new spec: a name up to 400 characters (the title limit is the server’s), a type, an optional flow and design level', () => {
    expect(CreateSpecBody.parse({ name: ' Dark mode ', type: 'feature', flow: 'design-first', designLevel: 'low-level' })).toEqual({
      name: 'Dark mode',
      type: 'feature',
      flow: 'design-first',
      designLevel: 'low-level',
    })
    expect(CreateSpecBody.safeParse({ name: 'x'.repeat(400), type: 'bugfix' }).success).toBe(true)
    expect(CreateSpecBody.safeParse({ name: 'x'.repeat(401), type: 'bugfix' }).success).toBe(false)
    expect(CreateSpecBody.safeParse({ name: 'A', type: 'epic' }).success).toBe(false)
    expect(CreateSpecBody.safeParse({ name: 'A', type: 'feature', flow: 'waterfall' }).success).toBe(false)
  })

  test('a workflow is the desktop workflow.json without its chat session', () => {
    const wf = { version: 1, flow: 'requirements-first', approvals: { requirements: { approvedAt: '2026-11-29T08:00:00.000Z' } }, createdAt: '2026-11-29T08:00:00.000Z', updatedAt: '2026-11-29T08:00:00.000Z' }
    expect(SpecWorkflow.safeParse(wf).success).toBe(true)
    expect(SpecWorkflow.safeParse({ ...wf, sessionId: 's1' }).success).toBe(false)
    expect(SpecWorkflow.safeParse({ ...wf, version: 2 }).success).toBe(false)
  })
})

describe('the typed client', () => {
  test('calls specs.projects.create on its path; a wrong body does not compile', async () => {
    const m = mockFetch(() => new Response('{"error":{"code":"forbidden","message":"no","requestId":"r"}}', { status: 403, headers: { 'content-type': 'application/json' } }))
    const c: PlatformClient = createPlatformClient({ baseUrl: 'http://localhost:8080', auth: { type: 'token', token: 'tok_1' }, fetch: m.fetch, retryDelaysMs: [] })
    await c.call('specs.projects.create', { params: { orgId: ORG }, body: { name: 'Checkout', key: 'CHK', visibility: 'private' } }).catch(() => undefined)
    expect(m.calls[0]?.url).toBe(`http://localhost:8080/api/v1/orgs/${ORG}/spec-projects`)
    expect(m.calls[0]?.method).toBe('POST')
    const typeChecks = (cl: PlatformClient) => {
      // @ts-expect-error visibility is required
      void cl.call('specs.projects.create', { params: { orgId: ORG }, body: { name: 'Checkout', key: 'CHK' } })
      // @ts-expect-error visibility is private or organisation
      void cl.call('specs.projects.create', { params: { orgId: ORG }, body: { name: 'Checkout', key: 'CHK', visibility: 'public' } })
      // @ts-expect-error the project id goes in params
      void cl.call('specs.specs.create', { params: { orgId: ORG }, body: { name: 'Dark mode', type: 'feature' } })
      // @ts-expect-error the Markdown route streams: it is a download() route
      void cl.call('specs.document.markdown', { params: { orgId: ORG, documentId: PROJECT } })
    }
    expect(typeof typeChecks).toBe('function')
  })
})
