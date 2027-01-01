/**
 * SAG-09 M1 on PostgreSQL: Ask the agent's chats from the routes to the records, the citations, the proposals and the
 * person's data. The routes run in a real app of the test world; the runner side (M2) is a recording `startTurn` and
 * `stopTurn`, and the tests end turns with `finishTurn` as the runner's events will. SPC-02's co-editing service applies
 * the suggestions of Suggest this change.
 *
 * Covers the test plan of #433 for M1: personal visibility (another member and another organisation get 404, the same
 * as a chat that does not exist), starting a chat on a document, the list and its cursor, send (the question and a
 * streaming answer, the title, `turn_in_progress`, idempotency, the text limits), a turn without a runner
 * (`runner_unavailable`), finishing a turn (citations only to what the person reads, markers removed, proposals checked
 * and numbered, the audit row, the usage meter), cancel and delete, apply (work items, Suggest this change with a change
 * that is not in the document, a second press, a viewer's 403, the kill switch of agent drafting), the limits (a full
 * chat, the person's daily turns, the organisation's daily cost shared with agent jobs), the kill switch
 * `specs.agent_chat`, retention, the OPS-07 deletion step and the personal export, the internal agent token (issue,
 * verify, revoke, expiry, scope and life limits, hidden from Connected apps), and that no question, answer or token
 * reaches a log line or an audit row.
 *
 * AGT-1 (#638): the chat's typed context (a document with its heading, a work item, a feedback item, a theme, a
 * knowledge file, a list page; the shape chats had before), the read checks that answer 404 for a target the person
 * cannot read, a question's own context, and `[item:KEY]` citations.
 *
 * AGT-4.1 (#650): a question's references (each kind, the chips stored with them, duplicates, the limits, a reference
 * the person may not read answering 404 with nothing stored, the kill switch `specs.agent_chat_references`), and that
 * they are in the person's export.
 * GRN-2 (#675): an answer's Questions card (kept on an answer that ended done only), the chat's `needsInput`, answering
 * or skipping it with `answers` (the person's message written from them, each card once, only by the chat's owner,
 * only while it is the chat's last message, every refusal of what the card does not take), and the personal export.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { sqlState, type OrgTx } from '@nexgile/db'
import { AGENT_CHAT_LIMITS, AgentChatDetail, FEATURE_TREE_MAX_DEPTH, SentAgentChatMessage, type AgentChatApplied, type AgentChatMessage, type AgentChatProposal, type AgentChatQuestion, type AgentChatTarget } from '@nexgile/platform-client'
import { getDocPageUrl } from '@nexgile/shared/docs/doc-links'
import { setDefaultAiConnection, shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import type { SpecsAgentConfig, SpecsCollabConfig } from '../../../config.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { deleteFile } from '../../../knowledge/files.ts'
import { createOAuthVerifier } from '../../../modules/oauth/verify.ts'
import { INTERNAL_AGENT_CLIENT_ID, issueInternalAgentToken, revokeInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { listGrants } from '../../../modules/oauth/grants.ts'
import type { ExportPartContext } from '../../../privacy/export-job.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { insertItem as insertFeedbackItem, insertTheme, writeItemTriage } from '../../../feedback/store.ts'
import { createThread } from '../../comments.ts'
import { createProjectDoc, updateProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext, updateSpec } from '../../store.ts'
import { keyOf } from '../../work-items/records.ts'
import { createWorkItem, updateWorkItem } from '../../work-items/service.ts'
import { agentChatEnvOf, configureAgentChat } from '../env.ts'
import { addTurnProposal, assigneeNamed, findProposalTarget, type NewAgentChatProposal, type NewDocumentProposal } from '../proposals.ts'
import { messageJson } from '../store.ts'
import { agentChatsPersonalPart, deleteAgentChatsOf, purgeAgentChats } from '../privacy.ts'
import { checkedProposals, finishTurn, type AgentChatEnv, type AgentChatTurnStart } from '../service.ts'

setDefaultTimeout(30_000)

const REQUIREMENTS = [
  '# Requirements Document: Sign-in',
  '',
  '## Introduction',
  '',
  'Sign-in takes one step today.',
  '',
  '## Requirements',
  '',
  '### Requirement 1: Two steps',
  '',
  'The system SHALL ask for a one-time code after the password.',
  '',
  '#### Acceptance Criteria',
  '',
  '1. WHEN the code is wrong THEN the system SHALL say **so** and ask again',
  '',
].join('\n')
const COMMIT = 'a'.repeat(40)

let w: OrgsWorld
let c: TwoOrgContext
let api: WorldApp
/** The app whose dependencies the chat environment uses (its metrics). */
let envApp: WorldApp
let collab: CollabService
let env: AgentChatEnv
let sctx: SpecsContext
let A = ''
let aiSlug = ''
let B = ''
let projectId = ''
let otherProjectId = ''
let specId = ''
let docId = ''
let otherDocId = ''
let knowledgeId = ''
/** AGT-1's targets: in the chat's project, and in the other project. */
const T = { itemId: '', itemKey: '', feedbackId: '', themeId: '', orgFileId: '', otherItemId: '', otherItemKey: '', otherFeedbackId: '', otherThemeId: '', otherFileId: '', deletedSpecItemId: '', deletedFileId: '', orgBDocId: '', deletedSpecItemKey: '' }
let repoFullName = ''
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'editor' | 'editor2' | 'viewer' | 'outsider' | 'limits' | 'cost' | 'notes' | 'extract' | 'extract2' | 'phases' | 'plan' | 'plan2' | 'features' | 'planFirst' | 'race' | 'cards', Person>
const flag = { on: true, knowledge: true, references: true, folders: true }
const DEFAULTS: SpecsAgentConfig = { jobMaxCostUsd: 1, jobTimeoutMs: 600_000, orgDailyCostUsd: 25, orgConcurrentJobs: 3, personJobsPerHour: 1000, mcpUrl: 'http://localhost:8080/mcp', chatMaxCostUsd: 0.5, chatTimeoutMs: 180_000, chatWorkflowMaxCostUsd: 5, chatWorkflowTimeoutMs: 900_000, chatRequestTimeoutMs: 3_600_000, chatRequestMaxCostUsd: 10, chatTurnsPerPersonPerDay: 60, chatRetentionDays: 180, chatSuggestionsPerTurn: 200, chatDocumentsPerTurn: 30, chatCommentsPerTurn: 20, webSearchUrl: 'https://html.duckduckgo.com/html/?q={query}' }
const cfg: SpecsAgentConfig = { ...DEFAULTS }
const started: AgentChatTurnStart[] = []
const stopped: Array<{ chatId: string; messageId: string }> = []
let runnerOn = true

/** Texts that must never be in a log line or an audit row. */
const secretTexts: string[] = []
const kept = (text: string) => (secretTexts.push(text), text)

const collabConfig = (base: SpecsCollabConfig): SpecsCollabConfig => ({ ...base, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 })

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'agc')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.editor2 = await w.signIn(`agc-editor2-${Date.now().toString(36)}@a.test`)
  P.limits = await w.signIn(`agc-limits-${Date.now().toString(36)}@a.test`)
  P.cost = await w.signIn(`agc-cost-${Date.now().toString(36)}@a.test`)
  // KB-4: an Editor of its own, so that its questions count toward nobody else's 60 a day
  P.notes = await w.signIn(`agc-notes-${Date.now().toString(36)}@a.test`)
  // WI-1's tests send as two people of their own, so the others' daily answers stay as the limits tests expect
  P.extract = await w.signIn(`agc-extract-${Date.now().toString(36)}@a.test`)
  P.extract2 = await w.signIn(`agc-extract2-${Date.now().toString(36)}@a.test`)
  // GRN-1.3's phases and assignees test sends as an Editor of its own too
  P.phases = await w.signIn(`agc-phases-${Date.now().toString(36)}@a.test`)
  // WI-2's too
  P.plan = await w.signIn(`agc-plan-${Date.now().toString(36)}@a.test`)
  P.plan2 = await w.signIn(`agc-plan2-${Date.now().toString(36)}@a.test`)
  // BRN-1.3's placement test asks as an Editor of its own too
  P.features = await w.signIn(`agc-features-${Date.now().toString(36)}@a.test`)
  // GRN-7's Plan first tests too
  P.planFirst = await w.signIn(`agc-plan-first-${Date.now().toString(36)}@a.test`)
  P.race = await w.signIn(`agc-race-${Date.now().toString(36)}@a.test`)
  // GRN-2's cards are asked and answered as an Editor of its own too
  P.cards = await w.signIn(`agc-cards-${Date.now().toString(36)}@a.test`)
  for (const p of [P.editor2, P.limits, P.cost, P.notes, P.extract, P.extract2, P.phases, P.plan, P.plan2, P.features, P.planFirst, P.race, P.cards]) await addMember(w, A, p, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  let doomedSpecId = ''

  const installationId = Bun.randomUUIDv7()
  const gitRepositoryId = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  repoFullName = `Acme-${Date.now().toString(36)}/App`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installationId}, ${A}, 'github', ${String(Date.now())}, 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${gitRepositoryId}, ${A}, ${installationId}, 'github', ${String(Date.now() + 1)}, ${repoFullName}, 'main', true, ${`https://github.test/${repoFullName}`}, ${`https://github.test/${repoFullName}.git`}, ${now}, ${now})`

  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Ask the agent', key: 'AGC', description: 'SAG-09', visibility: 'private' })
      projectId = project.id
      for (const p of [P.editor, P.editor2, P.limits, P.cost, P.notes, P.extract, P.extract2, P.phases, P.plan, P.plan2, P.features, P.planFirst, P.race, P.cards]) await putMember(tx, sctx, actor, project.id, p.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, project.id, { name: 'Sign-in', type: 'feature', markdown: { requirements: REQUIREMENTS } })
      specId = made.spec.id
      docId = made.documents.find((d) => d.kind === 'requirements')!.id
      await connectRepository(tx, sctx, actor, project.id, { gitRepositoryId })
      const other = await createProject(tx, sctx, actor, { name: 'Private other', key: 'AGO', description: 'SAG-09', visibility: 'private' })
      otherProjectId = other.id
      const otherSpec = await createSpec(tx, sctx, actor, other.id, { name: 'Billing', type: 'feature', markdown: { requirements: '# Requirements Document: Billing\n' } })
      otherDocId = otherSpec.documents.find((d) => d.kind === 'requirements')!.id

      // AGT-1: a work item, a feedback item in a theme, in each project; an item of a spec that is then deleted
      const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
      const item = await createWorkItem(tx, wctx, actor, project.id, { title: 'Ask for the code', specId, description: { purpose: 'The second step.', acceptance: ['A wrong code is refused'], outOfScope: '' } })
      T.itemId = item.id
      T.itemKey = keyOf(item)
      const otherItem = await createWorkItem(tx, wctx, actor, other.id, { title: 'Charge the card' })
      T.otherItemId = otherItem.id
      T.otherItemKey = keyOf(otherItem)
      const doomed = await createSpec(tx, sctx, actor, project.id, { name: 'Doomed', type: 'feature', markdown: { requirements: '# Requirements Document: Doomed\n' } })
      const gone = await createWorkItem(tx, wctx, actor, project.id, { title: 'Gone with its spec', specId: doomed.spec.id })
      T.deletedSpecItemId = gone.id
      T.deletedSpecItemKey = keyOf(gone)
      doomedSpecId = doomed.spec.id
      const at = new Date(w.clock.now)
      const newFeedback = (pid: string, title: string) =>
        insertFeedbackItem(tx, { projectId: pid, title, body: 'The code arrives late.', source: 'member', submitter: { kind: 'member', userId: P.viewer.userId }, metadata: {}, now: at })
      const theme = await insertTheme(tx, { projectId: project.id, title: 'Slow codes', description: 'Codes that arrive late', createdBy: P.owner.userId, now: at })
      T.themeId = theme.id
      const fb = await newFeedback(project.id, 'My code took a minute')
      T.feedbackId = fb.id
      await writeItemTriage(tx, fb.id, { status: 'planned', themeId: theme.id, duplicateOf: null }, at)
      T.otherFeedbackId = (await newFeedback(other.id, 'Invoices are late')).id
      T.otherThemeId = (await insertTheme(tx, { projectId: other.id, title: 'Invoices', description: null, createdBy: P.owner.userId, now: at })).id
    },
    { userId: P.owner.userId },
  )
  await w.t.admin`update specs set deleted_at = ${new Date(w.clock.now)} where id = ${doomedSpecId}`
  knowledgeId = Bun.randomUUIDv7()
  T.orgFileId = Bun.randomUUIDv7()
  T.otherFileId = Bun.randomUUIDv7()
  T.deletedFileId = Bun.randomUUIDv7()
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${knowledgeId}, ${A}, ${projectId}, 'Glossary.md', 'note', 'ready', ${P.owner.userId})`
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${T.orgFileId}, ${A}, null, 'Style guide.md', 'note', 'ready', ${P.owner.userId})`
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${T.otherFileId}, ${A}, ${otherProjectId}, 'Prices.md', 'note', 'ready', ${P.owner.userId})`
  await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${T.deletedFileId}, ${A}, ${projectId}, 'Old.md', 'note', 'deleted', ${P.owner.userId})`
  await w.t.db.withOrg(
    B,
    async (tx) => {
      const actorB = { userId: P.outsider.userId, source: 'person' as const }
      const projectB = await createProject(tx, sctx, actorB, { name: 'Globex', key: 'AGB', description: 'SAG-09', visibility: 'private' })
      const specB = await createSpec(tx, sctx, actorB, projectB.id, { name: 'Theirs', type: 'feature', markdown: { requirements: '# Requirements Document: Theirs\n' } })
      T.orgBDocId = specB.documents.find((d) => d.kind === 'requirements')!.id
    },
    { userId: P.outsider.userId },
  )

  api = w.app()
  apps.push(api)
  // ACC-2: the agent works on the organisation's default shared AI connection
  aiSlug = (await shareAiConnection(api, P.owner, A)).slug
  collab = await startCollab({
    db: w.t.db,
    config: collabConfig(api.config.specsCollab),
    logger: w.deps.logger,
    authenticator: api.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  envApp = api
  const base = agentChatEnvOf(api.deps)
  env = {
    ...base,
    config: cfg,
    now: () => w.clock.now,
    // BIG-2: with `specs.full_depth` a new page arrives with its text (with-text.integration.ts); these are the tests of the suggestions
    flagEnabled: (key) => (key === 'specs.full_depth' ? false : key === 'specs.knowledge' ? flag.knowledge : key === 'specs.agent_chat_references' ? flag.references : key === 'specs.knowledge_folders' ? flag.folders : flag.on),
    get startTurn() {
      return runnerOn ? (t: AgentChatTurnStart) => void started.push(t) : undefined
    },
    stopTurn: async (t) => void stopped.push({ chatId: t.chatId, messageId: t.messageId }),
  }
  configureAgentChat(env)
}, 120_000)

afterAll(async () => {
  configureAgentChat(null)
  await collab?.close()
  // No question, answer or token text in a log line or an audit row
  const logs = [...(w?.lines ?? []), ...apps.flatMap((a) => a.lines)].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.agent_chat.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const leaks = secretTexts.filter((s) => logs.includes(s) || audit.includes(s))
  await w?.close()
  expect(leaks).toEqual([])
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

// Each test gets a fresh app, so the route rules (20 messages a minute per person) count only its own requests
beforeEach(() => {
  api = w.app()
  apps.push(api)
})

const chatsPath = (orgId = A, project = projectId) => `/api/v1/orgs/${orgId}/spec-projects/${project}/agent-chats`
const chatPath = (id: string, orgId = A) => `/api/v1/orgs/${orgId}/agent-chats/${id}`

async function newChat(who: Person, context?: Record<string, unknown>, app = api): Promise<string> {
  const res = await app.call(who, 'POST', chatsPath(), context ? { context } : {})
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  return res.body.chat.id as string
}

async function send(who: Person, chatId: string, text: string, headers?: Record<string, string>, app = api, extra: Record<string, unknown> = {}): Promise<Answer> {
  return app.call(who, 'POST', `${chatPath(chatId)}/messages`, { text, ...extra }, headers)
}

async function sent(who: Person, chatId: string, text: string): Promise<SentAgentChatMessage> {
  const res = await send(who, chatId, text)
  if (res.status !== 202) throw new Error(`send answered ${res.status} ${res.text}`)
  return SentAgentChatMessage.parse(res.body)
}

async function detail(who: Person, chatId: string): Promise<AgentChatDetail> {
  const res = await api.call(who, 'GET', chatPath(chatId))
  if (res.status !== 200) throw new Error(`get answered ${res.status} ${res.text}`)
  return AgentChatDetail.parse(res.body)
}

/** A chat of `who` whose last answer ended `done` with `text` (the runner's whole answer). */
async function answered(who: Person, text: string, opts: { question?: string; costUsd?: number; commits?: Map<string, string>; context?: { documentId: string } } = {}) {
  const chatId = await newChat(who, opts.context)
  const s = await sent(who, chatId, opts.question ?? 'What does sign-in need?')
  const done = await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text, usage: { model: 'deepseek-chat', costUsd: opts.costUsd ?? 0.01, toolCalls: 3 }, ...(opts.commits ? { commits: opts.commits } : {}) })
  if (!done) throw new Error('the turn did not finish')
  return { chatId, messageId: s.messageId, message: done.message }
}

const proposalsBlock = (proposals: unknown[]) => `\n\n\`\`\`json\n${JSON.stringify({ proposals })}\n\`\`\`\n`

const auditRows = async (action: string, chatId: string) =>
  (await w.t.admin`select details from audit_events where action = ${action} and target_id = ${chatId} order by occurred_at`) as Array<{ details: Record<string, unknown> }>

// ── start, read, list ───────────────────────────────────────────────────────

describe('starting and reading chats', () => {
  test('a member starts a chat on a document of the project; it is empty, titled "" and not streaming', async () => {
    const res = await api.call(P.editor, 'POST', chatsPath(), { context: { documentId: docId } })
    expect(res.status).toBe(201)
    expect(res.body.chat).toMatchObject({ projectId, title: '', context: { documentId: docId }, messageCount: 0, streaming: false })
    const got = await detail(P.editor, res.body.chat.id)
    expect(got.messages).toEqual([])
  })

  test('a viewer may ask too (specs.project.view)', async () => {
    expect((await api.call(P.viewer, 'POST', chatsPath(), {})).status).toBe(201)
  })

  test("a document of another project, one the person cannot read, or a project that is not there is refused", async () => {
    // AGT-1: a target the person may not use is not found, as one that is not there (it was 400 before)
    const other = await api.call(P.owner, 'POST', chatsPath(), { context: { documentId: otherDocId } })
    expect([other.status, other.body.error.code]).toEqual([404, 'not_found'])
    const unknown = await api.call(P.editor, 'POST', chatsPath(), { context: { documentId: Bun.randomUUIDv7() } })
    expect(unknown.status).toBe(404)
    expect((await api.call(P.editor, 'POST', chatsPath(A, Bun.randomUUIDv7()), {})).status).toBe(404)
    // the editor is no member of the other private project
    expect((await api.call(P.editor, 'POST', chatsPath(A, otherProjectId), {})).status).toBe(404)
  })

  test("chats are personal: another member, an admin of the organisation and another organisation get 404, as for a chat that is not there", async () => {
    const chatId = await newChat(P.editor)
    const unknown = Bun.randomUUIDv7()
    for (const who of [P.editor2, P.viewer, P.outsider]) {
      for (const [method, suffix, body] of [
        ['GET', '', undefined],
        ['POST', '/messages', { text: 'Let me in' }],
        ['POST', '/cancel', undefined],
        ['DELETE', '', undefined],
        ['POST', `/messages/${Bun.randomUUIDv7()}/apply`, { proposalId: 'p1' }],
      ] as const) {
        const theirs = await api.call(who, method, `${chatPath(chatId)}${suffix}`, body)
        const none = await api.call(who, method, `${chatPath(unknown)}${suffix}`, body)
        expect({ who: who.email, method, suffix, status: theirs.status }).toEqual({ who: who.email, method, suffix, status: 404 })
        expect(theirs.body.error.code).toBe(none.body.error.code)
        expect(theirs.body.error.message).toBe(none.body.error.message)
      }
      expect((await api.call(who, 'GET', chatPath(chatId, B))).status).toBe(404)
    }
    // the organisation's owner does not see it either
    expect((await api.call(P.owner, 'GET', chatPath(chatId))).status).toBe(404)
    const listed = await api.call(P.editor2, 'GET', chatsPath())
    expect(listed.body.items.some((x: { id: string }) => x.id === chatId)).toBe(false)
    // the owner's own read works
    expect((await detail(P.editor, chatId)).chat.id).toBe(chatId)
  })

  test('signed out, every chat route answers 401', async () => {
    const chatId = await newChat(P.editor)
    for (const [method, path, body] of [
      ['GET', chatsPath(), undefined],
      ['POST', chatsPath(), {}],
      ['GET', chatPath(chatId), undefined],
      ['GET', `${chatPath(chatId)}/events`, undefined],
      ['POST', `${chatPath(chatId)}/messages`, { text: 'hi' }],
      ['POST', `${chatPath(chatId)}/cancel`, undefined],
      ['DELETE', chatPath(chatId), undefined],
      ['POST', `${chatPath(chatId)}/messages/${Bun.randomUUIDv7()}/apply`, { proposalId: 'p1' }],
    ] as const) {
      expect({ method, path, status: (await api.call(null, method, path, body)).status }).toEqual({ method, path, status: 401 })
    }
  })

  test('the list: newest first, one document only, page by page with a cursor; a cursor of something else is refused', async () => {
    const mine = []
    for (let i = 0; i < 3; i++) {
      w.clock.now += 1000
      mine.push(await newChat(P.editor2, i === 1 ? { documentId: docId } : undefined))
    }
    const all = await api.call(P.editor2, 'GET', `${chatsPath()}?limit=100`)
    expect(all.status).toBe(200)
    const ids = all.body.items.map((x: { id: string }) => x.id)
    expect(ids.slice(0, 3)).toEqual([...mine].reverse())
    const onDoc = await api.call(P.editor2, 'GET', `${chatsPath()}?documentId=${docId}`)
    expect(onDoc.body.items.map((x: { id: string }) => x.id)).toEqual([mine[1]])
    const first = await api.call(P.editor2, 'GET', `${chatsPath()}?limit=1`)
    expect(first.body.items.map((x: { id: string }) => x.id)).toEqual([mine[2]])
    expect(typeof first.body.nextCursor).toBe('string')
    const second = await api.call(P.editor2, 'GET', `${chatsPath()}?limit=1&cursor=${encodeURIComponent(first.body.nextCursor)}`)
    expect(second.body.items.map((x: { id: string }) => x.id)).toEqual([mine[1]])
    const bad = await api.call(P.editor2, 'GET', `${chatsPath()}?cursor=not-a-cursor`)
    expect([bad.status, bad.body.error.details?.[0]?.path]).toEqual([400, 'query.cursor'])
  })
})

// ── AGT-1: what a chat and a question are about ─────────────────────────────

describe('AGT-1: the context of a chat and of a question', () => {
  const chatCount = async () => ((await w.t.admin`select count(*)::int as n from spec_agent_chats where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
  const messageCount = async (chatId: string) => ((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId}`) as Array<{ n: number }>)[0]!.n
  const create = (who: Person, context: unknown) => api.call(who, 'POST', chatsPath(), { context })
  /** Ends the streaming answer, so the next question may be sent. */
  const finish = async (messageId: string) => {
    if (!(await finishTurn(env, { orgId: A, messageId, status: 'done', text: 'OK', usage: { costUsd: 0.001 } }))) throw new Error('the turn did not finish')
  }

  test('each kind of target starts a chat, for a viewer too, and comes back on it; the shape from before AGT-1 is a document', async () => {
    const contexts = [
      { kind: 'document', documentId: docId, headingId: 'requirement-1-two-steps' },
      { kind: 'document', documentId: docId },
      { kind: 'workItem', itemId: T.itemId },
      { kind: 'feedbackItem', itemId: T.feedbackId },
      { kind: 'theme', themeId: T.themeId },
      { kind: 'knowledgeFile', fileId: knowledgeId },
      // a file of the organisation: every project reads those
      { kind: 'knowledgeFile', fileId: T.orgFileId },
      { kind: 'page', page: 'feedback' },
    ]
    for (const context of contexts) {
      const res = await create(P.viewer, context)
      expect([res.status, res.body.chat?.context]).toEqual([201, context])
      expect((await detail(P.viewer, res.body.chat.id)).chat.context as unknown).toEqual(context)
    }
    const legacy = await create(P.viewer, { documentId: docId })
    expect([legacy.status, legacy.body.chat.context]).toEqual([201, { kind: 'document', documentId: docId }])
    const none = await create(P.viewer, {})
    expect([none.status, none.body.chat.context]).toEqual([201, null])
    // a chat stored before AGT-1 ({ documentId }) is read as a document; the list's document filter finds both shapes
    await w.t.admin`update spec_agent_chats set context = ${JSON.stringify({ documentId: docId })}::text::jsonb where id = ${legacy.body.chat.id}`
    expect((await detail(P.viewer, legacy.body.chat.id)).chat.context).toEqual({ kind: 'document', documentId: docId })
    const onDoc = await api.call(P.viewer, 'GET', `${chatsPath()}?documentId=${docId}&limit=100`)
    const ids = onDoc.body.items.map((x: { id: string }) => x.id)
    expect(ids).toContain(legacy.body.chat.id)
    expect(onDoc.body.items.filter((x: { context: { kind?: string } | null }) => x.context?.kind !== 'document')).toEqual([])
  })

  test('a target of another project or organisation, a deleted one, a wrong kind or a made-up id is not found, and no chat is stored', async () => {
    const refused = [
      { kind: 'document', documentId: otherDocId },
      { kind: 'document', documentId: T.orgBDocId },
      { kind: 'document', documentId: Bun.randomUUIDv7() },
      { kind: 'workItem', itemId: T.otherItemId },
      { kind: 'workItem', itemId: T.deletedSpecItemId },
      { kind: 'workItem', itemId: T.feedbackId },
      { kind: 'feedbackItem', itemId: T.otherFeedbackId },
      { kind: 'feedbackItem', itemId: T.itemId },
      { kind: 'theme', themeId: T.otherThemeId },
      { kind: 'theme', themeId: T.feedbackId },
      { kind: 'knowledgeFile', fileId: T.otherFileId },
      { kind: 'knowledgeFile', fileId: T.deletedFileId },
      { kind: 'knowledgeFile', fileId: Bun.randomUUIDv7() },
    ]
    const before = await chatCount()
    // the organisation's owner may read the other project: the target must be in the chat's own project
    for (const context of refused) {
      const res = await create(P.owner, context)
      // the reason lets the web app say that the target is gone, not the chat
      expect([context, res.status, res.body.error?.code, res.body.error?.details]).toEqual([context, 404, 'not_found', { reason: 'context_not_found' }])
    }
    // knowledge files while specs.knowledge is off for the organisation
    flag.knowledge = false
    try {
      expect((await create(P.owner, { kind: 'knowledgeFile', fileId: knowledgeId })).status).toBe(404)
      expect((await create(P.owner, { kind: 'knowledgeFile', fileId: T.orgFileId })).status).toBe(404)
    } finally {
      flag.knowledge = true
    }
    expect(await chatCount()).toBe(before)
  })

  test('a context of the wrong shape is refused with 400', async () => {
    const bad: unknown[] = [
      { kind: 'spreadsheet', id: docId },
      { kind: 'document' },
      { kind: 'workItem', itemId: T.itemKey },
      { kind: 'page', page: 'billing' },
      { kind: 'page', page: 'feedback', extra: 1 },
      { kind: 'document', documentId: docId, headingId: '../etc/passwd' },
      { kind: 'document', documentId: docId, headingId: 'x'.repeat(101) },
      // a passage belongs to a question, not to the chat
      { kind: 'document', documentId: docId, selection: { exact: 'code' } },
      { documentId: 'not-a-uuid' },
      { documentId: docId, kind: 'workItem' },
      'document',
      [],
    ]
    const before = await chatCount()
    for (const context of bad) {
      const res = await create(P.editor, context)
      expect([context, res.status, res.body.error?.code]).toEqual([context, 400, 'validation_failed'])
    }
    expect(await chatCount()).toBe(before)
  })

  test("a question takes its own context, the chat's when it names none, none with null; a forged one is not found and stores nothing", async () => {
    const chatContext = { kind: 'workItem', itemId: T.itemId }
    const chatId = await newChat(P.editor, chatContext)
    const onDoc = { kind: 'document', documentId: docId, headingId: 'requirement-1-two-steps', selection: { exact: 'one-time code', prefix: 'ask for a ', suffix: ' after the' } }
    // the largest passage, in characters JSON writes six to a character
    const widest = { kind: 'document', documentId: docId, selection: { exact: '\u0001'.repeat(2000), prefix: '\u0002'.repeat(64), suffix: '\u0003'.repeat(64) } }
    const asked: unknown[] = []
    for (const extra of [{}, { context: onDoc }, { context: null }, { context: { kind: 'page', page: 'items' } }, { context: widest }]) {
      const res = await send(P.editor, chatId, kept(`Question ${Bun.randomUUIDv7()}`), undefined, api, extra)
      expect(res.status).toBe(202)
      await finish(SentAgentChatMessage.parse(res.body).messageId)
      asked.push('context' in extra ? extra.context : chatContext)
    }
    const count = await messageCount(chatId)
    for (const [context, status] of [
      [{ kind: 'theme', themeId: T.otherThemeId }, 404],
      [{ kind: 'document', documentId: otherDocId, selection: { exact: 'Billing' } }, 404],
      [{ kind: 'workItem', itemId: T.deletedSpecItemId }, 404],
      [{ kind: 'page', page: 'nowhere' }, 400],
      [{ kind: 'document', documentId: docId, selection: { exact: '' } }, 400],
      [{ kind: 'document', documentId: docId, selection: { exact: 'x'.repeat(2001) } }, 400],
    ] as const) {
      const res = await send(P.editor, chatId, 'Should not be stored', undefined, api, { context })
      expect([context, res.status]).toEqual([context, status])
      if (status === 404) expect(res.body.error?.details).toEqual({ reason: 'context_not_found' })
    }
    expect(await messageCount(chatId)).toBe(count)
    const got = await detail(P.editor, chatId)
    expect(got.chat.context as unknown).toEqual(chatContext)
    expect(got.messages.filter((m) => m.role === 'person').map((m) => m.context as unknown)).toEqual(asked)
    // answers carry no context of their own
    expect(got.messages.filter((m) => m.role === 'agent').every((m) => m.context === undefined)).toBe(true)
    // a question stored before AGT-1 has none of its own (the chat's applies)
    const first = got.messages.find((m) => m.role === 'person')!
    await w.t.admin`update spec_agent_chat_messages set context = null where id = ${first.id}`
    expect((await detail(P.editor, chatId)).messages.find((m) => m.id === first.id)!.context).toBeUndefined()
  })

  test("the chat's context is not taken for a question once the person may no longer read it", async () => {
    const chatId = await newChat(P.editor, { kind: 'knowledgeFile', fileId: knowledgeId })
    flag.knowledge = false
    try {
      const s = await sent(P.editor, chatId, 'And now?')
      await finish(s.messageId)
      const refused = await send(P.editor, chatId, 'This file?', undefined, api, { context: { kind: 'knowledgeFile', fileId: knowledgeId } })
      expect(refused.status).toBe(404)
    } finally {
      flag.knowledge = true
    }
    const got = await detail(P.editor, chatId)
    expect(got.messages.filter((m) => m.role === 'person').map((m) => m.context)).toEqual([null])
    // the chat keeps its context: it applies again when the person may read it
    expect(got.chat.context).toEqual({ kind: 'knowledgeFile', fileId: knowledgeId })
  })

  test('a work item citation leads to an item of the chat\'s project only, by its key in any case', async () => {
    const text = `Track it in [item:${T.itemKey}] and [item:${T.itemKey.toLowerCase()}]. Not here: [item:${T.otherItemKey}], [item:AGC-999999999], [item:${T.deletedSpecItemKey}], [item:not a key].`
    const { message } = await answered(P.viewer, text)
    expect(message.citations).toEqual([
      { kind: 'item', marker: `[item:${T.itemKey}]`, itemId: T.itemId, key: T.itemKey, title: 'Ask for the code' },
      { kind: 'item', marker: `[item:${T.itemKey.toLowerCase()}]`, itemId: T.itemId, key: T.itemKey, title: 'Ask for the code' },
    ])
    for (const gone of [T.otherItemKey, 'AGC-999999999', T.deletedSpecItemKey, 'not a key']) expect(message.text).not.toContain(gone)
    expect(message.text).toContain(`[item:${T.itemKey}]`)
  })
})

describe('the links of an answer to comments', () => {
  test('a link whose id lost some characters opens the comment it names, and one to nothing leads to the document', async () => {
    const [thread] = (await w.t.admin`
      insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by)
      select ${Bun.randomUUIDv7()}, org_id, project_id, id, '{"type":"document"}'::jsonb, ${P.editor.userId} from spec_documents where id = ${docId} returning id`) as Array<{ id: string }>
    const page = 'http://localhost:5180/o/acme/specs/AGC/s/sign-in/requirements'
    const { message } = await answered(P.viewer, `See [one](${page}?thread=${thread!.id.slice(0, 15) + thread!.id.slice(17)}), [two](${page}?thread=${thread!.id}) and [three](${page}?thread=${Bun.randomUUIDv7()}).`)
    expect(message.text).toBe(`See [one](${page}?thread=${thread!.id}), [two](${page}?thread=${thread!.id}) and [three](${page}).`)
  })
})

// ── AGT-4: what a question points the agent at ──────────────────────────────

describe('AGT-4: the references of a question', () => {
  const messageCount = async (chatId: string) => ((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId}`) as Array<{ n: number }>)[0]!.n
  const finish = async (messageId: string) => {
    if (!(await finishTurn(env, { orgId: A, messageId, status: 'done', text: 'OK', usage: { costUsd: 0.001 } }))) throw new Error('the turn did not finish')
  }
  const withRefs = (who: Person, chatId: string, references: unknown, text = kept(`Question ${Bun.randomUUIDv7()}`)) => send(who, chatId, text, undefined, api, { references })

  test('each kind is taken for a viewer too, stored with what its chip shows, the same item twice once; the answer carries none', async () => {
    const passage = kept(`The system SHALL ask for a one-time code ${'é😀'.repeat(1200)}`)
    const refs = [
      { kind: 'document', id: docId },
      { kind: 'document', id: docId, headingId: 'requirement-1-two-steps' },
      { kind: 'document', id: docId, headingId: 'requirement-1-two-steps', passage },
      // a heading the document does not have is the whole document: the first one again
      { kind: 'document', id: docId, headingId: 'no-such-heading' },
      { kind: 'workItem', id: T.itemId },
      { kind: 'feedbackItem', id: T.feedbackId },
      { kind: 'theme', id: T.themeId },
      { kind: 'knowledgeFile', id: knowledgeId },
      { kind: 'knowledgeFile', id: T.orgFileId },
      { kind: 'member', id: P.editor.userId },
      // the organisation's owner has a role on every project: a member too
      { kind: 'member', id: P.owner.userId },
      { kind: 'workItem', id: T.itemId },
      { kind: 'member', id: P.editor.userId },
    ]
    const chatId = await newChat(P.viewer)
    const res = await withRefs(P.viewer, chatId, refs)
    expect(res.status).toBe(202)
    const body = SentAgentChatMessage.parse(res.body)
    const chip = { title: 'Requirements', documentKind: 'requirements', specId, specSlug: 'sign-in', documentName: null }
    const expected = [
      { kind: 'document', id: docId, headingId: null, heading: null, ...chip, passage: null },
      { kind: 'document', id: docId, headingId: 'requirement-1-two-steps', heading: 'Requirement 1: Two steps', ...chip, passage: null },
      {
        kind: 'document',
        id: docId,
        headingId: 'requirement-1-two-steps',
        heading: 'Requirement 1: Two steps',
        ...chip,
        passage: { quote: passage.slice(0, AGENT_CHAT_LIMITS.passageQuoteChars).replace(/[\uD800-\uDBFF]$/, ''), chars: [...passage].length },
      },
      { kind: 'workItem', id: T.itemId, key: T.itemKey, title: 'Ask for the code' },
      { kind: 'feedbackItem', id: T.feedbackId, number: expect.any(Number), title: 'My code took a minute' },
      { kind: 'theme', id: T.themeId, number: expect.any(Number), title: 'Slow codes' },
      { kind: 'knowledgeFile', id: knowledgeId, name: 'Glossary.md' },
      { kind: 'knowledgeFile', id: T.orgFileId, name: 'Style guide.md' },
      { kind: 'member', id: P.editor.userId, name: expect.any(String) },
      { kind: 'member', id: P.owner.userId, name: expect.any(String) },
    ]
    expect(body.question.references as unknown).toEqual(expected)
    expect(body.answer.references).toBeUndefined()
    const got = await detail(P.viewer, chatId)
    expect(got.messages.find((m) => m.role === 'person')!.references as unknown).toEqual(expected)
    // the passage's text is stored for the prompt, and never in the API's answer
    expect(JSON.stringify(got)).not.toContain(passage.slice(0, 300))
    const [row] = (await w.t.admin`select refs from spec_agent_chat_messages where id = ${body.question.id}`) as Array<{ refs: Array<{ passageText?: string }> }>
    expect(row!.refs.filter((r) => r.passageText).map((r) => r.passageText)).toEqual([passage])
    // a question without references stores none
    await finish(body.messageId)
    const plain = SentAgentChatMessage.parse((await withRefs(P.viewer, chatId, [])).body)
    expect(plain.question.references).toBeUndefined()
    expect(((await w.t.admin`select refs from spec_agent_chat_messages where id = ${plain.question.id}`) as Array<{ refs: unknown }>)[0]!.refs).toBeNull()
  })

  test("one the person may not read, of another project or organisation, deleted or made up is 404 with its index, and nothing is stored", async () => {
    const stranger = await w.signIn(`agc-stranger-${Date.now().toString(36)}@a.test`)
    // in the organisation, with no role on the private project
    await addMember(w, A, stranger, 'editor')
    const chatId = await newChat(P.editor)
    const count = await messageCount(chatId)
    const refused = [
      { kind: 'document', id: otherDocId },
      { kind: 'document', id: T.orgBDocId, passage: 'Theirs' },
      { kind: 'document', id: Bun.randomUUIDv7() },
      { kind: 'workItem', id: T.otherItemId },
      { kind: 'workItem', id: T.deletedSpecItemId },
      { kind: 'workItem', id: T.feedbackId },
      { kind: 'feedbackItem', id: T.otherFeedbackId },
      { kind: 'feedbackItem', id: T.itemId },
      { kind: 'theme', id: T.otherThemeId },
      { kind: 'knowledgeFile', id: T.otherFileId },
      { kind: 'knowledgeFile', id: T.deletedFileId },
      { kind: 'member', id: stranger.userId },
      { kind: 'member', id: P.outsider.userId },
      { kind: 'member', id: Bun.randomUUIDv7() },
    ]
    for (const ref of refused) {
      // the readable one first: the refused one's index is 1
      const res = await withRefs(P.editor, chatId, [{ kind: 'workItem', id: T.itemId }, ref], 'Should not be stored')
      expect([ref, res.status, res.body.error?.code, res.body.error?.details]).toEqual([ref, 404, 'not_found', { reason: 'reference_not_found', index: 1 }])
    }
    // knowledge files while specs.knowledge is off for the person
    flag.knowledge = false
    try {
      const res = await withRefs(P.editor, chatId, [{ kind: 'knowledgeFile', id: knowledgeId }], 'Should not be stored')
      expect([res.status, res.body.error?.details]).toEqual([404, { reason: 'reference_not_found', index: 0 }])
    } finally {
      flag.knowledge = true
    }
    expect(await messageCount(chatId)).toBe(count)
    // a person of another organisation does not learn that the chat exists
    expect((await withRefs(P.outsider, chatId, [{ kind: 'workItem', id: T.itemId }])).status).toBe(404)
  })

  test('the wrong shape, more than 30, or more than 64 KB of passages is refused with 400 and stores nothing', async () => {
    const chatId = await newChat(P.editor)
    const count = await messageCount(chatId)
    const half = 'p'.repeat(AGENT_CHAT_LIMITS.passageBytes / 2)
    const bad: unknown[] = [
      Array.from({ length: AGENT_CHAT_LIMITS.referencesPerMessage + 1 }, () => ({ kind: 'workItem', id: T.itemId })),
      [{ kind: 'document', id: docId, passage: `${half}x` }, { kind: 'document', id: docId, passage: half }],
      [{ kind: 'document', id: docId, passage: '€'.repeat(Math.floor(AGENT_CHAT_LIMITS.passageBytes / 3) + 1) }],
      [{ kind: 'document', id: docId, passage: '' }],
      [{ kind: 'document', id: docId, passage: ' \n\t ' }],
      [{ kind: 'document', id: docId, passage: 'a\u0000b' }],
      [{ kind: 'document', id: docId, headingId: '../etc/passwd' }],
      [{ kind: 'workItem', id: T.itemId, headingId: 'requirement-1-two-steps' }],
      [{ kind: 'workItem', id: T.itemKey }],
      [{ kind: 'spreadsheet', id: docId }],
      [{ kind: 'member' }],
      [{ kind: 'theme', id: T.themeId, extra: 1 }],
      { kind: 'theme', id: T.themeId },
      'all',
    ]
    for (const references of bad) {
      const res = await withRefs(P.editor, chatId, references, 'Should not be stored')
      expect([JSON.stringify(references).slice(0, 80), res.status, res.body.error?.code]).toEqual([JSON.stringify(references).slice(0, 80), 400, 'validation_failed'])
    }
    expect(await messageCount(chatId)).toBe(count)
    // a client cuts a passage to a length, also in the middle of an emoji (`wellFormed` of http/bind-routes.ts)
    const cut = await withRefs(P.editor, chatId, [{ kind: 'document', id: docId, passage: 'ha\uD83Dlf \uD83D' }])
    expect([cut.status, cut.body.question?.references?.[0]?.passage?.quote]).toEqual([202, 'ha\uFFFDlf'])
  })

  test('the largest question fits: 30 references, 64 KB of passages written six bytes to a character, and the longest text', async () => {
    const chatId = await newChat(P.editor)
    const small = Array.from({ length: AGENT_CHAT_LIMITS.referencesPerMessage - 2 }, (_, i) => `p${i}`)
    const room = AGENT_CHAT_LIMITS.passageBytes - small.join('').length
    const passages = ['\u0001'.repeat(Math.floor(room / 2)), '\u0002'.repeat(Math.ceil(room / 2))]
    const refs = [
      ...passages.map((passage) => ({ kind: 'document', id: docId, headingId: 'requirement-1-two-steps', passage })),
      ...small.map((passage) => ({ kind: 'document', id: docId, passage })),
    ]
    const res = await withRefs(P.editor, chatId, refs, '"'.repeat(AGENT_CHAT_LIMITS.messageChars))
    expect(res.status).toBe(202)
    expect(SentAgentChatMessage.parse(res.body).question.references).toHaveLength(AGENT_CHAT_LIMITS.referencesPerMessage)
  })

  test('the kill switch specs.agent_chat_references refuses a question with references, 403 feature_disabled; one without goes', async () => {
    const chatId = await newChat(P.editor)
    flag.references = false
    try {
      const count = await messageCount(chatId)
      const res = await withRefs(P.editor, chatId, [{ kind: 'workItem', id: T.itemId }], 'Should not be stored')
      expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual([403, 'feature_disabled', { flag: 'specs.agent_chat_references' }])
      expect(await messageCount(chatId)).toBe(count)
      const plain = await withRefs(P.editor, chatId, [])
      expect(plain.status).toBe(202)
      await finish(SentAgentChatMessage.parse(plain.body).messageId)
    } finally {
      flag.references = true
    }
    const back = await withRefs(P.editor, chatId, [{ kind: 'workItem', id: T.itemId }])
    expect(back.status).toBe(202)
  })

  test("references are in the person's export, with the passages they added", async () => {
    const person = await w.signIn(`agc-refexport-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, person, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'editor'), { userId: P.owner.userId })
    const chatId = await newChat(person)
    const passage = kept(`Exported passage ${Bun.randomUUIDv7()}`)
    expect((await withRefs(person, chatId, [{ kind: 'document', id: docId, passage }, { kind: 'workItem', id: T.itemId }], 'Export my references')).status).toBe(202)
    const files: Record<string, unknown> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: person.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const chats = files['agent-chats.json'] as Array<{ id: string; messages: Array<{ role: string; references: Array<Record<string, unknown>> | null }> }>
    const messages = chats.find((x) => x.id === chatId)!.messages
    expect(messages.map((m) => m.references?.map((r) => r.kind) ?? null)).toEqual([['document', 'workItem'], null])
    expect(messages[0]!.references![0]!.passageText).toBe(passage)
  })
})

// ── send ────────────────────────────────────────────────────────────────────

describe('sending a message', () => {
  test('202: the question is stored done and the answer streams; the runner is handed the turn; the title is the first question', async () => {
    const chatId = await newChat(P.editor, { documentId: docId })
    const question = kept(`Why does sign-in   need\ntwo steps? ${Bun.randomUUIDv7()}`)
    const before = started.length
    const s = await sent(P.editor, chatId, question)
    expect(s.question).toMatchObject({ role: 'person', status: 'done', text: question })
    expect(s.answer).toMatchObject({ id: s.messageId, role: 'agent', status: 'streaming', text: '', errorCode: null })
    expect(started.length).toBe(before + 1)
    expect(started.at(-1)).toMatchObject({ orgId: A, projectId, chatId, userId: P.editor.userId, questionId: s.question.id, messageId: s.messageId, maxCostUsd: 0.5 })
    const got = await detail(P.editor, chatId)
    expect(got.chat).toMatchObject({ title: question.replace(/\s+/g, ' '), messageCount: 2, streaming: true })
    expect(got.messages.map((m) => [m.role, m.status])).toEqual([
      ['person', 'done'],
      ['agent', 'streaming'],
    ])
  })

  test('a second message while the answer streams: 409 turn_in_progress; after it ends, the next goes through and the title stays', async () => {
    const chatId = await newChat(P.editor)
    const s = await sent(P.editor, chatId, 'First question')
    const again = await send(P.editor, chatId, 'Second question')
    expect([again.status, again.body.error.code]).toEqual([409, 'turn_in_progress'])
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'An answer.' })
    const next = await sent(P.editor, chatId, 'Second question')
    expect(next.answer.status).toBe('streaming')
    expect((await detail(P.editor, chatId)).chat.title).toBe('First question')
    await finishTurn(env, { orgId: A, messageId: next.messageId, status: 'canceled' })
  })

  test('two sends at once: one streams, the other is 409', async () => {
    const chatId = await newChat(P.editor)
    const [a, b] = await Promise.all([send(P.editor, chatId, 'One'), send(P.editor, chatId, 'Two')])
    expect([a.status, b.status].sort()).toEqual([202, 409])
    const streaming = (await detail(P.editor, chatId)).messages.filter((m) => m.status === 'streaming')
    expect(streaming).toHaveLength(1)
    await finishTurn(env, { orgId: A, messageId: streaming[0]!.id, status: 'canceled' })
  })

  test('an answer ends while a send holds the chat: no deadlock, the send is refused and the answer ends (SEC-025)', async () => {
    const chatId = await newChat(P.race)
    const first = await sent(P.race, chatId, 'First')
    let chatLocked!: () => void
    const holding = new Promise<void>((resolve) => (chatLocked = resolve))
    // a send that took the chat's lock on a snapshot from before the answer: it stores a streaming answer of its own
    const send = w.t.db
      .withOrg(A, async (tx) => {
        await tx.named('test.chat_lock')`select id from spec_agent_chats where id = ${chatId} and org_id = ${A} for update`
        chatLocked()
        await Bun.sleep(300)
        await tx.named('test.streaming_answer')`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at)
                 values (${Bun.randomUUIDv7()}, ${A}, ${chatId}, 'agent', '', 'streaming', now())`
      })
      .then(
        () => null,
        (err: unknown) => err,
      )
      .finally(() => chatLocked())
    await holding
    // `later`: a failed transaction is thrown, not tried again
    const ended = await finishTurn(env, { orgId: A, messageId: first.answer.id, status: 'canceled', queue: 'later' })
    expect(sqlState(await send)).toBe('23505')
    expect(ended?.message.status).toBe('canceled')
    expect((await detail(P.race, chatId)).messages.filter((m) => m.status === 'streaming')).toHaveLength(0)
  })

  test('the same Idempotency-Key twice: one question, one turn, the same answer id', async () => {
    const chatId = await newChat(P.editor)
    const key = Bun.randomUUIDv7()
    const before = started.length
    const a = await send(P.editor, chatId, 'Only once', { 'idempotency-key': key })
    const b = await send(P.editor, chatId, 'Only once', { 'idempotency-key': key })
    expect([a.status, b.status]).toEqual([202, 202])
    expect(b.body.messageId).toBe(a.body.messageId)
    expect(started.length).toBe(before + 1)
    expect((await detail(P.editor, chatId)).messages).toHaveLength(2)
    await finishTurn(env, { orgId: A, messageId: a.body.messageId, status: 'canceled' })
  })

  test('empty, blank and over-long questions are 400 validation_failed; 4,000 emoji are one character each', async () => {
    const chatId = await newChat(P.editor)
    for (const text of ['', '  \n ', 'a'.repeat(AGENT_CHAT_LIMITS.messageChars + 1), '😀'.repeat(AGENT_CHAT_LIMITS.messageChars + 1)]) {
      const res = await send(P.editor, chatId, text)
      expect({ len: text.length, status: res.status, code: res.body.error?.code }).toEqual({ len: text.length, status: 400, code: 'validation_failed' })
    }
    const emoji = await sent(P.editor, chatId, '😀'.repeat(AGENT_CHAT_LIMITS.messageChars))
    expect([...emoji.question.text].length).toBe(AGENT_CHAT_LIMITS.messageChars)
    await finishTurn(env, { orgId: A, messageId: emoji.messageId, status: 'canceled' })
  })

  test('without a runner the answer ends failed / runner_unavailable at once, and costs nothing', async () => {
    runnerOn = false
    try {
      const chatId = await newChat(P.editor)
      const s = await sent(P.editor, chatId, 'Is anyone there?')
      expect(s.answer).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable' })
      const usage = (await w.t.admin`select count(*)::int as n from usage_events where idempotency_key = ${`agent-chat-turn:${s.messageId}`}`) as Array<{ n: number }>
      expect(usage[0]!.n).toBe(0)
      // the chat takes the next question
      expect((await send(P.editor, chatId, 'Again?')).status).toBe(202)
    } finally {
      runnerOn = true
    }
  })

  test('ACC-2: with no AI connection the agent can use, a question is 409 agent_not_ready: nothing is stored and no turn starts', async () => {
    const chatId = await newChat(P.editor)
    const before = started.length
    await setDefaultAiConnection(api, P.owner, A, null)
    try {
      const res = await send(P.editor, chatId, 'Is there a connection?')
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([409, 'agent_not_ready', { reason: 'no_default_connection' }])
      expect(started.length).toBe(before)
      expect((await detail(P.editor, chatId)).messages).toHaveLength(0)
    } finally {
      await setDefaultAiConnection(api, P.owner, A, aiSlug)
    }
    const s = await sent(P.editor, chatId, 'Is there a connection now?')
    expect(s.answer.status).toBe('streaming')
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'canceled' })
  })
})

// ── finishing a turn ────────────────────────────────────────────────────────

describe('an answer that ends', () => {
  test('citations lead only to what the person may read; other markers leave the text; proposals are checked and numbered', async () => {
    const secretAnswer = kept(`Sign-in asks for a code ${Bun.randomUUIDv7()}`)
    const text = [
      `${secretAnswer} [doc:${docId}#requirement-1-two-steps] and [doc:${docId}#no-such-heading].`,
      `Not for you: [doc:${otherDocId}]. Not there: [doc:${Bun.randomUUIDv7()}].`,
      `Glossary [kb:${knowledgeId}#terms], unknown file [kb:${Bun.randomUUIDv7()}].`,
      `Code [code:${repoFullName.toLowerCase()}/src/login.ts:42], another repository [code:someone/else/src/a.ts:1].`,
    ].join('\n')
    const proposals = [
      { kind: 'suggestion', documentId: docId, summary: 'Say two steps', changes: [{ find: 'Sign-in takes one step today.', replace: 'Sign-in takes two steps.' }] },
      { kind: 'suggestion', documentId: otherDocId, summary: 'Not readable', changes: [{ find: 'Billing', replace: 'Payments' }] },
      { kind: 'work_items', summary: 'Track it', specId, items: [{ title: 'Ask for the code', purpose: 'Second step', type: 'task' }, { title: 'Rate-limit codes' }] },
      { kind: 'work_items', summary: 'Wrong spec', specId: Bun.randomUUIDv7(), items: [{ title: 'Backlog item' }] },
    ]
    const { chatId, messageId, message } = await answered(P.editor, text + proposalsBlock(proposals), { commits: new Map([[repoFullName.toLowerCase(), COMMIT]]) })
    expect(message.status).toBe('done')
    expect(message.text).not.toContain('```json')
    expect(message.text).not.toContain(otherDocId)
    expect(message.text).not.toContain('someone/else')
    expect(message.text).toContain(`[doc:${docId}#requirement-1-two-steps]`)
    const cites = message.citations.map((c) => (c.kind === 'doc' ? ['doc', c.documentId, c.blockId] : c.kind === 'kb' ? ['kb', c.fileId, c.title] : c.kind === 'code' ? ['code', c.repository, c.url] : c.kind === 'item' ? ['item', c.key, c.title] : c.kind === 'web' ? ['web', c.url, c.title] : ['file', c.attachmentId, c.name]))
    // M3: where the chip leads (a spec document by its spec's slug; a project document would carry its name)
    expect(message.citations.find((c) => c.kind === 'doc')).toMatchObject({ specSlug: expect.stringMatching(/^[a-z0-9][a-z0-9-]*$/), documentName: null, heading: 'Requirement 1: Two steps' })
    // a heading the document does not have: the whole document
    expect(message.citations.filter((c) => c.kind === 'doc')[1]).not.toHaveProperty('heading')
    expect(cites).toEqual([
      ['doc', docId, 'requirement-1-two-steps'],
      ['doc', docId, null],
      ['kb', knowledgeId, 'Glossary.md'],
      ['code', repoFullName, `https://github.test/${repoFullName}/blob/${COMMIT}/src/login.ts#L42`],
    ])
    expect(message.proposals.map((p) => [p.id, p.kind, p.kind === 'work_items' ? p.specId : p.kind === 'suggestion' ? p.documentId : null])).toEqual([
      ['p1', 'suggestion', docId],
      ['p2', 'work_items', specId],
      ['p3', 'work_items', null],
    ])
    expect(message.costUsd).toBe(0.01)
    // the audit row: counts, never text
    const rows = await auditRows('specs.agent_chat.turn_finished', chatId)
    expect(rows.at(-1)!.details).toMatchObject({ chat_id: chatId, message_id: messageId, status: 'done', citation_count: 4, proposal_count: 3, tool_calls: 3, cost_usd: 0.01, tools_unreachable: false })
    // one usage event for the turn
    const usage = (await w.t.admin`select meter, quantity::int as quantity from usage_events where idempotency_key = ${`agent-chat-turn:${messageId}`}`) as Array<{ meter: string; quantity: number }>
    expect(usage).toEqual([{ meter: 'specs.agent_chat_turns', quantity: 1 }])
    // a second finish changes nothing
    expect(await finishTurn(env, { orgId: A, messageId, status: 'failed' })).toBeNull()
  })

  test("a document's link to a file is a citation in an answer, of a connected repository only; a folder is its path", async () => {
    const text = `\`issue()\` #[[file:${repoFullName}//src/issue.js#L6-L9]] of #[[folder:${repoFullName}//src]], not #[[file:someone/else//src/a.ts]].`
    const { message } = await answered(P.editor, text, { commits: new Map([[repoFullName.toLowerCase(), COMMIT]]) })
    expect(message.text).toBe(`\`issue()\` [code:${repoFullName}/src/issue.js:6] of \`${repoFullName}/src\`, not.`)
    expect(message.citations).toMatchObject([{ kind: 'code', path: 'src/issue.js', line: 6, url: `https://github.test/${repoFullName}/blob/${COMMIT}/src/issue.js#L6` }])
  })

  test('a guide of the app that the agent names by its file is a link to its page behind Help', async () => {
    const { message } = await answered(P.editor, 'Under **History**, see [Approvals in Specs](./specs-approvals.md) and `specs-editing.md`.')
    expect(message.text).toBe(`Under **History**, see [Approvals in Specs](${getDocPageUrl('specs-approvals')}) and [Editing specs](${getDocPageUrl('specs-editing')}).`)
  })

  test("an export of a platform is cited as a file: the line is one of its words, and the file has other ones (DBR-9)", async () => {
    const files = ['now/sys_remote_update_set_buying.xml', 'crm/Purchasing_1_2_0_5.zip', 'sap/t169g.tabu.json']
    const { message } = await answered(P.editor, files.map((path) => `[code:${repoFullName}/${path}:5]`).join(' and '), { commits: new Map([[repoFullName.toLowerCase(), COMMIT]]) })
    expect(message.citations.map((c) => (c.kind === 'code' ? [c.path, c.line, c.url] : c.kind))).toEqual(files.map((path) => [path, null, `https://github.test/${repoFullName}/blob/${COMMIT}/${path}`]))
  })

  test('a code citation without the commit links the default branch; the person who cannot read a document gets no link to it', async () => {
    const { message } = await answered(P.editor2, `See [code:${repoFullName}/README.md] and [doc:${otherDocId}#x].`)
    expect(message.citations.map((c) => (c.kind === 'code' ? c.url : c.kind))).toEqual([`https://github.test/${repoFullName}/blob/main/README.md`])
    expect(message.text).toBe(`See [code:${repoFullName}/README.md] and.`)
  })

  test('a failed answer keeps its text and proposals are not read from it', async () => {
    const chatId = await newChat(P.editor)
    const s = await sent(P.editor, chatId, 'Go')
    const done = await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'failed', errorCode: 'cost_limit', text: `Half an answer${proposalsBlock([{ kind: 'work_items', summary: 's', items: [{ title: 't' }] }])}`, usage: { costUsd: 0.5 } })
    expect(done!.message).toMatchObject({ status: 'failed', errorCode: 'cost_limit', proposals: [] })
    expect(done!.message.text).toContain('Half an answer')
  })

  test('an answer that was canceled or failed keeps the proposals its tools had made, and they can be applied', async () => {
    for (const status of ['canceled', 'failed'] as const) {
      const chatId = await newChat(P.cards)
      const s = await sent(P.cards, chatId, 'Get started')
      const made = { id: 'p1', kind: 'work_items', summary: 'Track it', specId: null, items: [{ title: `Ask for the code (${status})` }], applied: null }
      await w.t.admin`update spec_agent_chat_messages set proposals = ${JSON.stringify([made])}::text::jsonb where id = ${s.messageId}`
      const done = await finishTurn(env, { orgId: A, messageId: s.messageId, status })
      expect(done!.message.proposals).toMatchObject([{ id: 'p1', summary: 'Track it', applied: null }])
      const applied = await api.call(P.cards, 'POST', `${chatPath(chatId)}/messages/${s.messageId}/apply`, { proposalId: 'p1' })
      expect([applied.status, applied.body.error?.code]).toEqual([200, undefined])
    }
  })
})

// ── cancel and delete ───────────────────────────────────────────────────────

describe('stop and delete', () => {
  test('Stop ends the streaming answer canceled and tells the runner; with nothing streaming it says so', async () => {
    const chatId = await newChat(P.editor)
    const s = await sent(P.editor, chatId, 'Long question')
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'partial' }).then(() => undefined)
    const s2 = await sent(P.editor, chatId, 'Another')
    const res = await api.call(P.editor, 'POST', `${chatPath(chatId)}/cancel`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ canceled: true, message: { id: s2.messageId, status: 'canceled', errorCode: null } })
    expect(stopped.at(-1)).toEqual({ chatId, messageId: s2.messageId })
    const again = await api.call(P.editor, 'POST', `${chatPath(chatId)}/cancel`)
    expect(again.body).toEqual({ canceled: false, message: null })
  })

  test('Delete: a streaming answer is canceled, the chat is gone for its owner (404) and audited with its message count', async () => {
    const chatId = await newChat(P.editor)
    const s = await sent(P.editor, chatId, 'Delete me')
    const res = await api.call(P.editor, 'DELETE', chatPath(chatId))
    expect(res.status).toBe(204)
    expect(stopped.at(-1)).toEqual({ chatId, messageId: s.messageId })
    expect((await api.call(P.editor, 'GET', chatPath(chatId))).status).toBe(404)
    expect((await api.call(P.editor, 'DELETE', chatPath(chatId))).status).toBe(404)
    const listed = await api.call(P.editor, 'GET', `${chatsPath()}?limit=100`)
    expect(listed.body.items.some((x: { id: string }) => x.id === chatId)).toBe(false)
    expect((await auditRows('specs.agent_chat.deleted', chatId)).map((r) => r.details.message_count)).toEqual([2])
  })
})

// ── apply ───────────────────────────────────────────────────────────────────

describe('applying a proposal', () => {
  const apply = (who: Person, chatId: string, messageId: string, proposalId: string) => api.call(who, 'POST', `${chatPath(chatId)}/messages/${messageId}/apply`, { proposalId })

  test('Create makes the work items in the spec, records them on the proposal, and a second press is 409 proposal_applied', async () => {
    const { chatId, messageId } = await answered(P.editor, `Two items${proposalsBlock([{ kind: 'work_items', summary: 'Track it', specId, items: [{ title: 'Ask for the code', purpose: 'Second step', type: 'task' }, { title: 'Rate-limit codes' }] }])}`)
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect(res.status).toBe(200)
    const made = res.body.proposal.applied.workItems as Array<{ id: string; key: string }>
    expect(made.map((m) => m.key)).toHaveLength(2)
    const items = (await w.t.admin`select title, spec_id from work_items where id = any(${`{${made.map((m) => m.id).join(',')}}`}::uuid[]) order by title`) as Array<{ title: string; spec_id: string }>
    expect(items).toEqual([
      { title: 'Ask for the code', spec_id: specId },
      { title: 'Rate-limit codes', spec_id: specId },
    ])
    const refs = (await w.t.admin`select distinct source_ref from work_item_events where item_id = ${made[0]!.id} and field = 'created'`) as Array<{ source_ref: string }>
    expect(refs.map((r) => r.source_ref)).toEqual([`agent-chat:${chatId}`])
    const again = await apply(P.editor, chatId, messageId, 'p1')
    expect([again.status, again.body.error.code]).toEqual([409, 'proposal_applied'])
    expect((await auditRows('specs.agent_chat.proposal_applied', chatId)).map((r) => [r.details.kind, r.details.count])).toEqual([['work_items', 2]])
    // a proposal that is not there, or an answer of another chat
    expect((await apply(P.editor, chatId, messageId, 'p9')).status).toBe(404)
    const other = await newChat(P.editor)
    expect((await apply(P.editor, other, messageId, 'p1')).status).toBe(404)
  })

  test('a viewer may ask but neither Suggest this change nor Create: 403, and the proposals stay open', async () => {
    const { chatId, messageId } = await answered(
      P.viewer,
      `Two proposals${proposalsBlock([
        { kind: 'suggestion', documentId: docId, summary: 's', changes: [{ find: 'Sign-in takes', replace: 'Signing in takes' }] },
        { kind: 'work_items', summary: 's', items: [{ title: 'Not for viewers' }] },
      ])}`,
    )
    for (const id of ['p1', 'p2']) expect({ id, status: (await apply(P.viewer, chatId, messageId, id)).status }).toEqual({ id, status: 403 })
    expect((await detail(P.viewer, chatId)).messages[1]!.proposals.map((p) => p.applied)).toEqual([null, null])
  })

  test('Suggest this change makes agent suggestions for the changes found once; one not found is skipped', async () => {
    const { chatId, messageId } = await answered(
      P.editor,
      `Change it${proposalsBlock([{ kind: 'suggestion', documentId: docId, summary: 'Two steps', changes: [{ find: 'Sign-in takes one step today.', replace: 'Sign-in takes two steps.' }, { find: 'Text that is not in the document', replace: 'x' }] }])}`,
    )
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect(res.status).toBe(200)
    const applied = res.body.proposal.applied as { suggestionIds: string[]; skipped: number }
    expect([applied.suggestionIds.length, applied.skipped]).toEqual([1, 1])
    const rows = (await w.t.admin`select source, source_ref, author_user_id from spec_suggestions where id = ${applied.suggestionIds[0]!}`) as Array<{ source: string; source_ref: unknown; author_user_id: string }>
    // SPC-04 keeps an agent suggestion's details as its source_ref; the suggestion list shows `agentChatId`
    expect(rows).toEqual([{ source: 'agent', source_ref: { agentChatId: chatId }, author_user_id: P.editor.userId }])
    const listed = await api.call(P.editor, 'GET', `/api/v1/orgs/${A}/documents/${docId}/suggestions`)
    expect(listed.body.items.find((x: { id: string }) => x.id === applied.suggestionIds[0])).toMatchObject({ source: 'agent', sourceRef: { agentChatId: chatId } })
    expect((await apply(P.editor, chatId, messageId, 'p1')).status).toBe(409)
  })

  test('a change copied from the Markdown (a list item\'s number, a heading\'s #s, bold markers) is found in the text', async () => {
    const { chatId, messageId } = await answered(
      P.editor,
      `Mark it${proposalsBlock([
        {
          kind: 'suggestion',
          documentId: docId,
          summary: 'Say it plainly',
          changes: [
            { find: '1. WHEN the code is wrong THEN the system SHALL say **so** and ask again', replace: '1. WHEN the code is wrong THEN the system SHALL say **so** and ask for a new code' },
            { find: '#### Acceptance Criteria', replace: '#### Acceptance criteria' },
          ],
        },
      ])}`,
    )
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect(res.status).toBe(200)
    const applied = res.body.proposal.applied as { suggestionIds: string[]; skipped: number }
    expect([applied.suggestionIds.length, applied.skipped]).toEqual([2, 0])
    const rows = (await w.t.admin`select id, after_text as text from spec_suggestions where id = any(${`{${applied.suggestionIds.join(',')}}`}::uuid[])`) as Array<{ id: string; text: string | null }>
    // the markers are not in the suggested text either
    expect(rows.map((r) => r.text).sort()).toEqual(['Acceptance criteria', 'WHEN the code is wrong THEN the system SHALL say so and ask for a new code'])
  })

  // Found in #1120: a new row of a table, proposed in the chat as `the cell |\n| the next row`, stood in the cell as words with escaped pipes
  test('a row and a criterion that the agent adds in a replacement are a row and a criterion once accepted, and never words of the quoted ones', async () => {
    const actor = { userId: P.owner.userId, source: 'person' as const }
    const documents = await w.t.db.withOrg(
      A,
      async (tx) =>
        (
          await createSpec(tx, sctx, actor, projectId, {
            name: 'Notices',
            type: 'feature',
            markdown: {
              requirements: ['# Requirements Document: Notices', '', '### Requirement 1: Send', '', 'The desk reads mail. It has no other way.', '', '#### Acceptance Criteria', '', '1. WHEN a limit is broken THE SYSTEM SHALL send one notice', '2. THE SYSTEM SHALL name the clause', ''].join('\n'),
              design: ['# Design Document: Notices', '', '| Column | Type | Notes |', '| --- | --- | --- |', '| `window_end` | `TIMESTAMP` | `window_start + 60 minutes` |', '| `sent_at` | `TIMESTAMP` | time the send succeeded |', ''].join('\n'),
            },
          })
        ).documents,
      { userId: P.owner.userId, name: 'test' },
    )
    const idOf = (kind: string) => documents.find((d) => d.kind === kind)!.id
    const markdownOf = async (kind: string) => ((await w.t.admin`select markdown from spec_documents where id = ${idOf(kind)}`) as Array<{ markdown: string }>)[0]!.markdown
    const suggested = async (kind: string, changes: Array<{ find: string; replace: string }>) => {
      const { chatId, messageId } = await answered(P.editor, `Add${proposalsBlock([{ kind: 'suggestion', documentId: idOf(kind), summary: 'Add', changes }])}`)
      const res = await apply(P.editor, chatId, messageId, 'p1')
      expect(res.status).toBe(200)
      const applied = res.body.proposal.applied as { suggestionIds: string[]; skipped: number }
      for (const id of applied.suggestionIds) expect((await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/suggestions/${id}/accept`)).status).toBe(200)
      return [applied.suggestionIds.length, applied.skipped]
    }

    // inside a cell, across the marks of its code, and a whole row quoted with its pipes
    expect(
      await suggested('design', [
        { find: 'time the send succeeded', replace: 'time the send succeeded |\n| `message_id` | `VARCHAR(320)` | null until sent' },
        { find: 'window_start + 60 minutes', replace: 'window_start + 60 minutes`, the end of the hour |\n| `due_at` | `TIMESTAMP` | capped at `window_end' },
      ]),
    ).toEqual([2, 0])
    expect(await suggested('design', [{ find: '| `message_id` | `VARCHAR(320)` | null until sent |', replace: '| `message_id` | `VARCHAR(320)` | null until sent |\n| `reason` | `TEXT` | why it was not sent |' }])).toEqual([1, 0])
    expect((await markdownOf('design')).trimEnd().split('\n').slice(2)).toEqual([
      '| Column | Type | Notes |',
      '| --- | --- | --- |',
      '| `window_end` | `TIMESTAMP` | `window_start + 60 minutes`, the end of the hour |',
      '| `due_at` | `TIMESTAMP` | capped at `window_end` |',
      '| `sent_at` | `TIMESTAMP` | time the send succeeded |',
      '| `message_id` | `VARCHAR(320)` | null until sent |',
      '| `reason` | `TEXT` | why it was not sent |',
    ])
    // a row that does not fit the table has no place
    const { chatId, messageId } = await answered(P.editor, `Add${proposalsBlock([{ kind: 'suggestion', documentId: idOf('design'), summary: 'Add', changes: [{ find: 'why it was not sent', replace: 'why it was not sent |\n| `only` | two' }] }])}`)
    expect((await apply(P.editor, chatId, messageId, 'p1')).status).toBe(409)

    // a criterion after the first one goes to the end of the list, with the next free number; a paragraph after the quoted sentence's
    expect(
      await suggested('requirements', [
        { find: '1. WHEN a limit is broken THE SYSTEM SHALL send one notice', replace: '1. WHEN a limit is broken THE SYSTEM SHALL send one notice within the hour\n2. THE SYSTEM SHALL send ten notices an hour at most' },
        { find: 'It has no other way.', replace: 'It has no other way today.\n\nA screen may come later.' },
      ]),
    ).toEqual([4, 0])
    const requirements = await markdownOf('requirements')
    expect(requirements).toContain('The desk reads mail. It has no other way today.\n\nA screen may come later.\n\n#### Acceptance Criteria')
    expect(requirements.slice(requirements.indexOf('1. ')).trimEnd().split('\n').filter((line) => line !== '')).toEqual([
      '1. WHEN a limit is broken THE SYSTEM SHALL send one notice within the hour',
      '2. THE SYSTEM SHALL name the clause',
      '3. THE SYSTEM SHALL send ten notices an hour at most',
    ])
  })

  test('when no change is found the refusal answers and the proposal can be pressed again', async () => {
    const { chatId, messageId } = await answered(P.editor, `Nothing fits${proposalsBlock([{ kind: 'suggestion', documentId: docId, summary: 's', changes: [{ find: 'Nowhere in the text', replace: 'x' }] }])}`)
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect([res.status, res.body.error.code]).toEqual([409, 'anchor_not_found'])
    expect((await detail(P.editor, chatId)).messages[1]!.proposals[0]!.applied).toBeNull()
  })

  test('with specs.agent_drafting off, Suggest this change is refused and nothing is marked', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.agent_drafting', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const offEnv: AgentChatEnv = { ...env, suggestions: { ...env.suggestions, flagEnabled: (key, ctx) => flags.isEnabled(key, ctx) } }
    configureAgentChat(offEnv)
    try {
      const { chatId, messageId } = await answered(P.editor, `Change${proposalsBlock([{ kind: 'suggestion', documentId: docId, summary: 's', changes: [{ find: 'Sign-in takes', replace: 'Signing in takes' }] }])}`)
      const res = await apply(P.editor, chatId, messageId, 'p1')
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await detail(P.editor, chatId)).messages[1]!.proposals[0]!.applied).toBeNull()
    } finally {
      configureAgentChat(env)
      flags.stop?.()
    }
  })
})

// ── AGT-2.2: what the tools proposed ────────────────────────────────────────

describe('AGT-2.2: applying what the tools proposed', () => {
  const apply = (who: Person, chatId: string, messageId: string, proposalId: string, confirm = false) =>
    api.call(who, 'POST', `${chatPath(chatId)}/messages/${messageId}/apply`, confirm ? { proposalId, confirm: true } : { proposalId })
  const owner = () => ({ userId: P.owner.userId, source: 'person' as const })
  const inA = <T>(fn: (tx: OrgTx) => Promise<T>) => w.t.db.withOrg(A, fn, { userId: P.owner.userId })

  /** A work item of the chat's project, made by the project's owner. */
  async function item(title: string): Promise<{ id: string; key: string; target: AgentChatTarget }> {
    const row = await inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), projectId, { title }))
    const key = keyOf(row)
    return { id: row.id, key, target: { type: 'work_item', id: row.id, label: `${key} ${title}` } }
  }

  /** A product document of the chat's project. */
  async function productDoc(title: string): Promise<AgentChatTarget> {
    const name = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`
    const doc = await inA((tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'product', name, title }))
    return { type: 'document', id: doc.id, label: title }
  }

  /** A spec of the chat's project with its documents. */
  async function spec(name: string): Promise<AgentChatTarget> {
    const made = await inA((tx) => createSpec(tx, sctx, owner(), projectId, { name: `${name} ${Date.now().toString(36)}`, type: 'feature' }))
    return { type: 'spec', id: made.spec.id, label: made.spec.title }
  }

  /**
   * A chat of `who` whose answer's tools proposed `proposals` while it streamed (as the MCP tools add them), then ended
   * `status` with `text`. `before` runs while the answer still streams.
   */
  async function proposed(who: Person, proposals: NewAgentChatProposal[], opts: { text?: string; status?: 'done' | 'failed' | 'canceled'; before?: (t: { chatId: string; messageId: string }) => Promise<void> } = {}) {
    const chatId = await newChat(who)
    const s = await sent(who, chatId, 'Change what needs changing')
    for (const p of proposals) await w.t.db.withOrg(A, (tx) => addTurnProposal(tx, s.messageId, p), { userId: who.userId })
    await opts.before?.({ chatId, messageId: s.messageId })
    const done = await finishTurn(env, { orgId: A, messageId: s.messageId, status: opts.status ?? 'done', text: opts.text ?? 'Here is what I would change.', usage: { costUsd: 0.01 } })
    if (!done) throw new Error('the turn did not finish')
    return { chatId, messageId: s.messageId, message: done.message }
  }

  const documentProposal = (over: Partial<NewDocumentProposal>): NewDocumentProposal => ({
    kind: 'document',
    summary: 'A new document',
    documentType: 'product',
    title: 'Untitled',
    name: null,
    specType: null,
    flow: null,
    scope: null,
    markdown: '## Overview\n\nWhat it is.\n',
    ...over,
  })

  const appliedOf = async (who: Person, chatId: string, id: string) => (await detail(who, chatId)).messages[1]!.proposals.find((p) => p.id === id)!.applied

  test("the tools' proposals come first and a proposals block of the text is numbered after them; a canceled or failed answer keeps the ones its tools made; while it streams, apply is 409", async () => {
    const it = await item('Streamed item')
    let streaming = 0
    const { chatId, messageId, message } = await proposed(
      P.editor,
      [
        { kind: 'rename', summary: 'Clearer', target: it.target, title: 'A clearer title' },
        { kind: 'work_items', summary: 'Track', specId: null, items: [{ title: 'Tracked' }] },
      ],
      {
        text: `Two from my tools, more below${proposalsBlock([
          { kind: 'suggestion', documentId: docId, summary: 'Two steps', changes: [{ find: 'Sign-in takes one step today.', replace: 'Sign-in takes two steps.' }] },
          // the text cannot carry the new kinds: only a tool can propose them
          { kind: 'delete', summary: 'Gone', target: it.target },
        ])}`,
        before: async (t) => {
          const res = await apply(P.editor, t.chatId, t.messageId, 'p1')
          streaming = res.status
          expect(res.body.error.code).toBe('turn_in_progress')
        },
      },
    )
    expect(streaming).toBe(409)
    expect(message.proposals.map((p) => [p.id, p.kind])).toEqual([
      ['p1', 'rename'],
      ['p2', 'work_items'],
      ['p3', 'suggestion'],
    ])
    expect((await apply(P.editor, chatId, messageId, 'p1')).status).toBe(200)
    for (const status of ['canceled', 'failed'] as const) {
      const ended = await proposed(P.editor, [{ kind: 'work_items', summary: 'Track', specId: null, items: [{ title: 'Made before the end' }] }], { status })
      expect([status, ended.message.proposals.map((p) => [p.id, p.kind])]).toEqual([status, [['p1', 'work_items']]])
    }
  })

  test('a document that an answer proposes again replaces its earlier proposal, and the numbers go on', async () => {
    const name = `carts-${Date.now().toString(36)}`
    const design = (summary: string, over: Partial<NewDocumentProposal> = {}) => documentProposal({ documentType: 'system_design', title: 'Carts', name, summary, ...over })
    const { chatId, messageId, message } = await proposed(
      P.owner,
      [design('First'), design('A feature of the same name', { documentType: 'feature' }), design('Another design', { name: `${name}-2` }), design('Better')],
      { text: `Four from my tools${proposalsBlock([{ kind: 'suggestion', documentId: docId, summary: 'Two steps', changes: [{ find: 'Sign-in takes one step today.', replace: 'Sign-in takes two steps.' }] }])}` },
    )
    expect(message.proposals.map((p) => [p.id, p.summary])).toEqual([
      ['p2', 'A feature of the same name'],
      ['p3', 'Another design'],
      ['p4', 'Better'],
      ['p5', 'Two steps'],
    ])
    expect((await apply(P.owner, chatId, messageId, 'p1')).status).toBe(404)
    expect((await apply(P.owner, chatId, messageId, 'p4')).status).toBe(200)
  })

  test('Create on a spec proposal makes the spec as the person; its text arrives as agent suggestions, one per section, and the text is unchanged', async () => {
    const markdown = '## Overview\n\nEvery change is logged.\n\n## Storage\n\nRows in `audit_events`, kept 400 days.\n\n```md\n## Not a section\n```\n'
    const title = `Audit logging ${Date.now().toString(36)}`
    const { chatId, messageId } = await proposed(P.editor, [documentProposal({ documentType: 'spec', title, specType: 'feature', flow: 'design-first', markdown })])
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    const applied = res.body.proposal.applied as AgentChatApplied
    expect(applied.created).toMatchObject({ type: 'spec', specId: expect.any(String), specSlug: expect.stringMatching(/^audit-logging-/), name: null })
    expect([applied.suggestionIds?.length, applied.skipped]).toEqual([2, 0])
    const [made] = (await w.t.admin`select s.workflow->>'flow' as flow, s.created_by as by, d.kind, d.markdown from specs s join spec_documents d on d.spec_id = s.id where d.id = ${applied.created!.id}`) as Array<{ flow: string; by: string; kind: string; markdown: string }>
    // design-first: the agent's text goes into the design
    expect(made).toMatchObject({ flow: 'design-first', by: P.editor.userId, kind: 'design' })
    // GRN-1.2: it starts with its title only, so the accepted sections are not beside the starter's placeholders
    expect(made!.markdown).toBe(`# Design Document: ${title}\n`)
    const rows = (await w.t.admin`select author_user_id as author, source, source_ref as ref, status, document_id as doc, after_text as text from spec_suggestions where id = any(${`{${applied.suggestionIds!.join(',')}}`}::uuid[]) order by array_position(${`{${applied.suggestionIds!.join(',')}}`}::uuid[], id)`) as Array<Record<string, unknown>>
    expect(rows.map((r) => [r.author, r.source, r.ref, r.status, r.doc])).toEqual(Array(2).fill([P.editor.userId, 'agent', { agentChatId: chatId, agentChatMessageId: messageId }, 'pending', applied.created!.id]))
    expect(String(rows[1]!.text)).toContain('## Not a section')
    // the audit row names what was made
    expect((await auditRows('specs.agent_chat.proposal_applied', chatId)).map((r) => [r.details.kind, r.details.target_type, r.details.target_id, r.details.count])).toEqual([['document', 'spec', applied.created!.id, 2]])
    // once only; another person's press is 404, as for a chat that is not there
    const again = await apply(P.editor, chatId, messageId, 'p1')
    expect([again.status, again.body.error.code]).toEqual([409, 'proposal_applied'])
    for (const who of [P.editor2, P.owner, P.outsider]) expect((await apply(who, chatId, messageId, 'p1')).status).toBe(404)
  })

  test('QAL-1: the first draft of requirements arrives with each requirement on its own: one is turned down, and the others stand in their order, whichever was taken first', async () => {
    const requirement = (n: number) => `### Requirement ${n}: Part ${n}\n\n**User Story:** As a customer, I want part ${n}.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks for part ${n} THE SYSTEM SHALL answer.\n`
    const markdown = `## Introduction\n\nReturns.\n\n## Requirements\n\n${[1, 2, 3, 4].map(requirement).join('\n')}`
    const draft = async (title: string, text = markdown) => {
      const { chatId, messageId } = await proposed(P.owner, [documentProposal({ documentType: 'spec', title: `${title} ${Date.now().toString(36)}`, flow: 'requirements-first', markdown: text })])
      const res = await apply(P.owner, chatId, messageId, 'p1')
      expect([res.status, res.body.error ?? null]).toEqual([200, null])
      return res.body.proposal.applied as { created: { id: string }; suggestionIds: string[]; skipped: number }
    }
    const { created, suggestionIds, skipped } = await draft('Returns')
    const rows = (await w.t.admin`select id, after_text as text from spec_suggestions where document_id = ${created.id}`) as Array<{ id: string; text: string }>
    expect(suggestionIds.map((id) => rows.find((row) => row.id === id)!.text.split('\n')[0])).toEqual(['Introduction', 'Requirements', ...[1, 2, 3, 4].map((n) => `Requirement ${n}: Part ${n}`)])
    expect(skipped).toBe(0)
    const decide = async (at: number, what: 'accept' | 'reject') => expect((await api.call(P.owner, 'POST', `/api/v1/orgs/${A}/suggestions/${suggestionIds[at]}/${what}`)).status).toBe(200)
    await decide(5, 'accept')
    await decide(3, 'reject')
    for (const at of [2, 4, 0, 1]) await decide(at, 'accept')
    const headings = async () => ((await w.t.admin`select markdown from spec_documents where id = ${created.id}`) as Array<{ markdown: string }>)[0]!.markdown.split('\n').filter((line) => /^#{2,3} /.test(line))
    expect(await headings()).toEqual(['## Introduction', '## Requirements', '### Requirement 1: Part 1', '### Requirement 3: Part 3', '### Requirement 4: Part 4'])

    // more of them than one document takes suggestions of: the sections stay whole, and nothing is left out
    const long = await draft('Many', `## Introduction\n\nMany.\n\n## Requirements\n\n${Array.from({ length: 60 }, (_, i) => `### Requirement ${i + 1}: Part\n\nText.\n`).join('\n')}`)
    expect([long.suggestionIds.length, long.skipped]).toEqual([2, 0])
  })

  test('TRC-1.2: the sources of a proposal go with the suggestions of its sections, checked again as the person; what no longer holds is left out and counted', async () => {
    const quote = 'Rows of the audit log are kept 400 days.'
    const add = (name: string) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: P.owner.userId, chunks: [{ path: ['Retention'], text: quote }] })
    const [here, gone] = [await add(`Retention ${Date.now().toString(36)}.md`), await add(`Old retention ${Date.now().toString(36)}.md`)]
    const markdown = '## Overview\n\nEvery change is logged.\n\n## Storage\n\nRows are kept 400 days.\n'
    const sources = [here, gone].map((fileId) => ({ anchor: '#storage', anchorText: 'Storage', fileId, section: 'Retention', quote }))
    const { chatId, messageId, message } = await proposed(P.owner, [documentProposal({ documentType: 'spec', title: `Audit sources ${Date.now().toString(36)}`, specType: 'feature', flow: 'design-first', markdown, sources, sourceCount: 2 })])
    // the person is told how many, never the words of a file (their rights on it may change)
    for (const shown of [messageJson(message), (await detail(P.owner, chatId)).messages[1]!]) {
      expect(shown.proposals[0]).toMatchObject({ sourceCount: 2 })
      expect(JSON.stringify(shown)).not.toContain(quote)
    }
    await w.t.db.withOrg(A, (tx) => deleteFile(tx, gone), { userId: P.owner.userId })
    const res = await apply(P.owner, chatId, messageId, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    expect(res.text).not.toContain(quote)
    const applied = res.body.proposal.applied as AgentChatApplied
    expect([applied.suggestionIds?.length, applied.sourcesLeft]).toEqual([2, 1])
    const rows = (await w.t.admin`select anchor, file_id as file, quote, suggestion_id as suggestion, activated_at as active, created_by as by, source from requirement_sources where document_id = ${applied.created!.id}`) as Array<Record<string, unknown>>
    expect([...rows]).toEqual([{ anchor: '#storage', file: here, quote, suggestion: applied.suggestionIds![1], active: null, by: P.owner.userId, source: 'agent' }])
  })

  test('a product and a system design document: created with their name and title, then the suggestions; a name taken since is 409 and the proposal stays open', async () => {
    const name = `billing-${Date.now().toString(36)}`
    const pricing = `pricing-${Date.now().toString(36)}`
    const { chatId, messageId } = await proposed(P.editor, [
      documentProposal({ documentType: 'system_design', title: 'Billing service', name, scope: 'service', markdown: '# Billing service\n\n## Billing\n\nInvoices go out monthly.\n' }),
      documentProposal({ documentType: 'product', title: 'Pricing', name: pricing, markdown: 'No headings: one section.' }),
      documentProposal({ documentType: 'steering', title: 'Taken', name: pricing }),
    ])
    const design = await apply(P.editor, chatId, messageId, 'p1')
    expect(design.status).toBe(200)
    expect(design.body.proposal.applied.created).toMatchObject({ type: 'system_design', name, specId: null })
    expect(design.body.proposal.applied.suggestionIds).toHaveLength(1)
    // neither the hints of the scope's template nor a second title stand beside the agent's sections
    const [made] = (await w.t.admin`select d.markdown, s.after_text as text from spec_documents d join spec_suggestions s on s.document_id = d.id where d.id = ${design.body.proposal.applied.created.id}`) as Array<{ markdown: string; text: string }>
    expect(made!.markdown).toBe('---\ninclusion: manual\nkind: system-design\nscope: service\n---\n\n# Billing service\n')
    expect(made!.text).toStartWith('Billing\n')
    const product = await apply(P.editor, chatId, messageId, 'p2')
    expect([product.status, product.body.proposal.applied.suggestionIds.length]).toEqual([200, 1])
    const taken = await apply(P.editor, chatId, messageId, 'p3')
    expect([taken.status, taken.body.error.code]).toEqual([409, 'name_taken'])
    expect(await appliedOf(P.editor, chatId, 'p3')).toBeNull()
  })

  test('GRN-1.2: a feature document is made in the Features tab from the feature sections, then the suggestions; a feature name taken since is 409, a product name is not', async () => {
    const stamp = Date.now().toString(36)
    const name = `shopping-list-${stamp}`
    const { chatId, messageId } = await proposed(P.editor, [
      documentProposal({ documentType: 'feature', title: 'Shopping list 🛒', name, markdown: '## Overview\n\nA list of what to buy, shared in the household.\n\n## Requirements\n\nWHEN an item runs out THE SYSTEM SHALL add it to the list.\n' }),
    ])
    const later = await proposed(P.owner, [documentProposal({ documentType: 'feature', title: 'Taken', name })])
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    const applied = res.body.proposal.applied as AgentChatApplied
    expect(applied.created).toMatchObject({ type: 'feature', name, specId: null, specSlug: null })
    expect([applied.suggestionIds?.length, applied.skipped]).toEqual([2, 0])
    const [made] = (await w.t.admin`select kind, title, markdown, position from spec_documents where id = ${applied.created!.id}`) as Array<{ kind: string; title: string; markdown: string; position: string | null }>
    // a feature document: a place in the feature tree, its title only (no lines of guidance), and the agent's sections
    // only as suggestions, so each section is in it once when they are accepted
    expect(made).toMatchObject({ kind: 'feature', title: 'Shopping list 🛒', position: expect.any(String), markdown: '# Shopping list 🛒\n' })
    const texts = (await w.t.admin`select after_text as text from spec_suggestions where id = any(${`{${applied.suggestionIds!.join(',')}}`}::uuid[]) order by created_at, id`) as Array<{ text: string }>
    expect(texts.map((t) => t.text.split('\n')[0])).toEqual(['Overview', 'Requirements'])
    expect((await auditRows('specs.agent_chat.proposal_applied', chatId)).map((r) => [r.details.target_type, r.details.target_id])).toEqual([['feature', applied.created!.id]])
    const taken = await apply(P.owner, later.chatId, later.messageId, 'p1')
    expect([taken.status, taken.body.error.code]).toEqual([409, 'name_taken'])
    expect(await appliedOf(P.owner, later.chatId, 'p1')).toBeNull()
    // a feature's name is unique among features only: a product document of the same name does not stop it
    const product = `pricing-${stamp}`
    await inA((tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'product', name: product, title: 'Pricing' }))
    const next = await proposed(P.editor, [documentProposal({ documentType: 'feature', title: 'Pricing', name: product })])
    const same = await apply(P.editor, next.chatId, next.messageId, 'p1')
    expect([same.status, same.body.proposal?.applied?.created?.type]).toEqual([200, 'feature'])
  })

  test('GRN-1.2: a feature and the spec of the same name are linked, whichever is created first, so that the finished spec brings the feature up to date; another name is not', async () => {
    const tag = Date.now().toString(36)
    const spec = (title: string) => documentProposal({ documentType: 'spec', title, flow: 'requirements-first', markdown: '## Introduction\n\nNeighbours lend tools.\n' })
    const feature = (title: string, name: string) => documentProposal({ documentType: 'feature', title, name, markdown: '## Overview\n\nNeighbours lend tools.\n' })
    const { chatId, messageId } = await proposed(P.editor, [
      feature(`Borrow requests ${tag}`, `requests-to-borrow-${tag}`),
      spec(`Borrow requests ${tag}`),
      spec(`Tool list ${tag}`),
      feature(`Tool list ${tag}`, `tool-list-${tag}`),
      spec(`Reminders ${tag}`),
    ])
    const created = async (id: string) => {
      const res = await apply(P.editor, chatId, messageId, id)
      expect([res.status, res.body.error ?? null]).toEqual([200, null])
      return res.body.proposal.applied.created as NonNullable<AgentChatApplied['created']>
    }
    const featuresOf = async (specId: string | null) =>
      ((await w.t.admin`select document_id as id from spec_feature_links where spec_id = ${specId}`) as Array<{ id: string }>).map((r) => r.id)
    const first = await created('p1')
    expect(await featuresOf((await created('p2')).specId)).toEqual([first.id])
    // the spec first: linked once its feature is created
    const early = await created('p3')
    expect(await featuresOf(early.specId)).toEqual([])
    const later = await created('p4')
    expect(await featuresOf(early.specId)).toEqual([later.id])
    expect(await featuresOf((await created('p5')).specId)).toEqual([])
  })

  test('QAL: of two features with the title of a proposed spec or design none is taken silently, unless one is of the same answer or has the name; a card says which of the two it changes', async () => {
    const tag = `twins${Date.now().toString(36)}`
    const feature = (name: string, title = `Basket ${tag}`) => documentProposal({ documentType: 'feature', title, name: `${name}-${tag}`, markdown: '## Overview\n\nWhat somebody wants to buy.\n' })
    const spec = (title = `Basket ${tag}`) => documentProposal({ documentType: 'spec', title, flow: 'requirements-first', markdown: '## Introduction\n\nWhat somebody wants to buy.\n' })
    const create = async (at: { chatId: string; messageId: string }, id = 'p1') => {
      const res = await apply(P.features, at.chatId, at.messageId, id)
      expect([res.status, res.body.error ?? null]).toEqual([200, null])
      return res.body.proposal.applied.created as NonNullable<AgentChatApplied['created']>
    }
    const featuresOf = async (specId: string | null) => ((await w.t.admin`select document_id as id from spec_feature_links where spec_id = ${specId}`) as Array<{ id: string }>).map((r) => r.id)
    const target = (id: string) => w.t.db.withOrg(A, (tx) => findProposalTarget(tx, projectId, P.features.userId, { type: 'document', id }), { userId: P.features.userId })

    // one alone is taken, whatever its name is, and has no more than its title on a card
    const older = await create(await proposed(P.features, [feature('first')]))
    const alone = await create(await proposed(P.features, [spec()]))
    expect(await featuresOf(alone.specId)).toEqual([older.id])
    expect((await target(older.id))!.label).toBe(`Basket ${tag}`)
    await w.t.admin`update specs set title = 'done', slug = ${`done-${tag}`} where id = ${alone.specId}`

    // the answer makes a second one and its spec: that one is meant, not the older
    const both = await proposed(P.features, [feature('second', `BASKET ${tag}`), spec()])
    const younger = await create(both, 'p1')
    const own = await create(both, 'p2')
    expect(await featuresOf(own.specId)).toEqual([younger.id])
    await w.t.admin`update specs set title = 'done', slug = ${`done-too-${tag}`} where id = ${own.specId}`
    expect([(await target(older.id))!.label, (await target(younger.id))!.label]).toEqual([`Basket ${tag} (first-${tag})`, `BASKET ${tag} (second-${tag})`])

    // a later answer names neither: a person chooses
    const neither = await create(await proposed(P.features, [spec()]))
    expect(await featuresOf(neither.specId)).toEqual([])
    // a design by its title: neither; by the name of one: that one
    const design = (name: string) => documentProposal({ documentType: 'system_design', title: `Basket ${tag} design`, name, scope: 'module', markdown: '## Overview\n\nA list for each person.\n' })
    const featureOf = async (id: string) => ((await w.t.admin`select design_feature_id as id from spec_documents where id = ${id}`) as Array<{ id: string | null }>)[0]!.id
    expect(await featureOf((await create(await proposed(P.features, [design(`how-${tag}`)]))).id)).toBeNull()
    expect(await featureOf((await create(await proposed(P.features, [design(`second-${tag}-design`)]))).id)).toBe(younger.id)

    // what the agent suggests for one of the two says which one, also when the title is as long as titles are
    const suggested = (documentId: string) => w.t.db.withOrg(A, (tx) => checkedProposals(tx, { userId: P.features.userId, projectId }, [{ kind: 'suggestion', documentId, summary: 's', changes: [{ find: 'a', replace: 'b' }] } as never]), { userId: P.features.userId })
    expect(await suggested(younger.id)).toMatchObject([{ kind: 'suggestion', documentTitle: `BASKET ${tag} (second-${tag})` }])
    const long = '🧺'.repeat(160) + tag
    await w.t.admin`update spec_documents set title = ${long} where id = any(${[older.id, younger.id]})`
    for (const [id, name] of [[older.id, 'first'], [younger.id, 'second']] as const) {
      const label = (await target(id))!.label
      expect(label.endsWith(` (${name}-${tag})`)).toBe(true)
      expect(label.length).toBeLessThanOrEqual(300)
    }
    // once one of them is gone, or retired, the other is one alone again
    const isAlone = async () => {
      const last = (await target(younger.id))!.label
      return [last.endsWith('…'), last.length <= 300, last.includes(`second-${tag}`)]
    }
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${older.id}`
    expect(await isAlone()).toEqual([true, true, false])
    await w.t.admin`update spec_documents set deleted_at = null, retired_at = now() where id = ${older.id}`
    expect(await isAlone()).toEqual([true, true, false])
  })

  test('MAP-4: the design that Reverse engineering writes for a feature is the design of that feature, whichever is created first; one that is no feature\'s, a second one and another scope stay what they are', async () => {
    const tag = Date.now().toString(36)
    const feature = (name: string, title: string) => documentProposal({ documentType: 'feature', title, name: `${name}-${tag}`, markdown: '## Overview\n\nPremiums are chased.\n' })
    const design = (name: string, title: string, scope: NewDocumentProposal['scope'] = 'module') => documentProposal({ documentType: 'system_design', title, name: `${name}-${tag}-design`, scope, markdown: '## Overview\n\nA nightly job writes the letters.\n' })
    const { chatId, messageId } = await proposed(P.features, [
      feature('chasing', `Chasing ${tag}`),
      design('chasing', `Chasing ${tag} design`),
      design('letters', `Letters ${tag} design`),
      feature('letters', `Letters ${tag}`),
      // by its title, when its name was taken or cut
      feature('claims', `Death claims ${tag}`),
      documentProposal({ documentType: 'system_design', title: `death claims ${tag} DESIGN`, name: `claims-2-${tag}`, scope: 'module' }),
      design('logging', `Logging ${tag} design`),
      feature('bonus', `Bonus ${tag}`),
      design('bonus', `Bonus ${tag} design`, 'service'),
      design('unmade', `Unmade ${tag} design`),
      feature('unmade', `Unmade ${tag}`),
    ])
    const create = async (id: string) => {
      const res = await apply(P.features, chatId, messageId, id)
      expect([id, res.status, res.body.error ?? null]).toEqual([id, 200, null])
      return res.body.proposal.applied as AgentChatApplied
    }
    const designs = async () =>
      (await w.t.admin`select d.name, d.design_scope as scope, f.name as feature, d.markdown from spec_documents d left join spec_documents f on f.id = d.design_feature_id
                       where d.project_id = ${projectId} and d.kind = 'system_design' and d.name like ${`%${tag}%`} and d.deleted_at is null order by d.created_at, d.id`) as Array<{ name: string; scope: string; feature: string | null; markdown: string }>
    await create('p1')
    const made = await create('p2')
    // its text waits as suggestions, below its title alone, and the file says whose design it is
    expect(made.suggestionIds).toHaveLength(1)
    expect((await designs())[0]!.markdown).toMatch(new RegExp(`^---\\n[\\s\\S]*scope: feature\\nfeature: chasing-${tag}\\n---\\n+# Chasing ${tag} design\\n$`))
    // the design first: a piece until its feature is there
    const early = await create('p3')
    expect((await designs()).find((d) => d.name === `letters-${tag}-design`)).toMatchObject({ scope: 'module', feature: null })
    await create('p4')
    expect(early.created!.id).toBeTruthy()
    for (const id of ['p5', 'p6', 'p7', 'p8', 'p9']) await create(id)
    // one that a person deleted before its feature was created is not brought back
    const unmade = await create('p10')
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${unmade.created!.id}`
    await create('p11')
    expect((await designs()).map(({ name, scope, feature: of }) => [name, scope, of])).toEqual([
      [`chasing-${tag}-design`, 'feature', `chasing-${tag}`],
      [`letters-${tag}-design`, 'feature', `letters-${tag}`],
      [`claims-2-${tag}`, 'feature', `claims-${tag}`],
      [`logging-${tag}-design`, 'module', null],
      [`bonus-${tag}-design`, 'service', null],
    ])
    // the feature has its design already: another one is a piece of the system
    const again = await proposed(P.features, [documentProposal({ documentType: 'system_design', title: `Chasing ${tag} design`, name: `chasing-${tag}-2`, scope: 'module' })])
    expect((await apply(P.features, again.chatId, again.messageId, 'p1')).status).toBe(200)
    expect((await designs()).at(-1)).toMatchObject({ name: `chasing-${tag}-2`, scope: 'module', feature: null })
  })

  test('BRN-1.2: a feature document is created with its sections as suggestions, under the feature it names when the project has it by then, else at the top', async () => {
    const tag = Date.now().toString(36)
    const [checkout, payment, refunds] = [`checkout-${tag}`, `payment-${tag}`, `refunds-${tag}`]
    const { chatId, messageId } = await proposed(P.editor, [
      documentProposal({ documentType: 'feature', title: 'Checkout', name: checkout, markdown: '## Overview\n\nPaying for the cart.\n\n## Requirements\n\n- A card is charged once.\n' }),
      documentProposal({ documentType: 'feature', title: 'Payment', name: payment, parent: checkout }),
      documentProposal({ documentType: 'feature', title: 'Refunds', name: refunds, parent: checkout }),
    ])
    const parentOf = async (name: string) =>
      ((await w.t.admin`select d.kind, p.name as parent from spec_documents d left join spec_documents p on p.id = d.parent_id where d.project_id = ${projectId} and d.spec_id is null and d.name = ${name} and d.deleted_at is null`) as Array<{ kind: string; parent: string | null }>)[0]
    // pressed before its parent was created: at the top
    const early = await apply(P.editor, chatId, messageId, 'p2')
    expect([early.status, early.body.proposal.applied.created]).toEqual([200, { type: 'feature', id: expect.any(String), specId: null, specSlug: null, name: payment }])
    expect(await parentOf(payment)).toEqual({ kind: 'feature', parent: null })
    const made = await apply(P.editor, chatId, messageId, 'p1')
    expect([made.status, made.body.proposal.applied.suggestionIds.length, made.body.proposal.applied.skipped]).toEqual([200, 2, 0])
    expect(await parentOf(checkout)).toEqual({ kind: 'feature', parent: null })
    // BRN-1.3: the one pressed early moved under it when it was created
    expect(await parentOf(payment)).toEqual({ kind: 'feature', parent: checkout })
    // its parent there now: under it
    expect((await apply(P.editor, chatId, messageId, 'p3')).status).toBe(200)
    expect(await parentOf(refunds)).toEqual({ kind: 'feature', parent: checkout })
    const sugg = (await w.t.admin`select source, status from spec_suggestions where id = any(${`{${made.body.proposal.applied.suggestionIds.join(',')}}`}::uuid[])`) as Array<{ source: string; status: string }>
    expect(sugg).toEqual([{ source: 'agent', status: 'pending' }, { source: 'agent', status: 'pending' }])
    // a Viewer cannot create one: 403 and the proposal stays open
    const viewer = await proposed(P.viewer, [documentProposal({ documentType: 'feature', title: 'Search', name: `search-${tag}` })])
    expect((await apply(P.viewer, viewer.chatId, viewer.messageId, 'p1')).status).toBe(403)
    expect(await appliedOf(P.viewer, viewer.chatId, 'p1')).toBeNull()
  })

  test('BRN-1.2: a feature whose parent is at the deepest level, or was deleted, is created at the top (propose_document refuses one that names itself)', async () => {
    const tag = Date.now().toString(36)
    const chain = Array.from({ length: FEATURE_TREE_MAX_DEPTH }, (_, i) => `level${i + 1}-${tag}`)
    const [deep, orphan] = [`deep-${tag}`, `orphan-${tag}`]
    const { chatId, messageId } = await proposed(P.editor, [
      ...chain.map((name, i) => documentProposal({ documentType: 'feature', title: `Level ${i + 1}`, name, ...(i > 0 ? { parent: chain[i - 1] } : {}) })),
      documentProposal({ documentType: 'feature', title: 'Too deep', name: deep, parent: chain.at(-1)! }),
      documentProposal({ documentType: 'feature', title: 'Orphan', name: orphan, parent: chain[0] }),
    ])
    const parentOf = async (name: string) =>
      ((await w.t.admin`select p.name as parent from spec_documents d left join spec_documents p on p.id = d.parent_id where d.project_id = ${projectId} and d.spec_id is null and d.name = ${name} and d.deleted_at is null`) as Array<{ parent: string | null }>)[0]?.parent
    for (let i = 0; i < chain.length; i++) expect((await apply(P.editor, chatId, messageId, `p${i + 1}`)).status).toBe(200)
    expect(await parentOf(chain.at(-1)!)).toBe(chain.at(-2)!)
    // the parent is at level 5: the new feature is made, at the top, and its suggestions are there
    const tooDeep = await apply(P.editor, chatId, messageId, `p${chain.length + 1}`)
    expect([tooDeep.status, tooDeep.body.proposal.applied.created.name]).toEqual([200, deep])
    expect(await parentOf(deep)).toBeNull()
    // the parent was deleted meanwhile: the top
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and spec_id is null and name = ${chain[0]!}`
    expect((await apply(P.editor, chatId, messageId, `p${chain.length + 2}`)).status).toBe(200)
    expect(await parentOf(orphan)).toBeNull()
  })

  test('GRN-1.3: work items go in the proposal\'s phase (made on Create when new, found again by its name) with the assignees chosen; an assignee who may not take items refuses Create and makes nothing', async () => {
    const stamp = Date.now().toString(36)
    const build = `Build ${stamp} 🔨`
    const launch = `Launch ${stamp}`
    const phasesNamed = async (name: string) => (await w.t.admin`select id from spec_project_phases where org_id = ${A} and project_id = ${projectId} and lower(name) = lower(${name})`) as Array<{ id: string }>
    const { chatId, messageId } = await proposed(P.phases, [
      { kind: 'work_items', summary: 'Build', specId: null, phase: { id: null, name: build }, items: [{ title: `Shelf of tools ${stamp}`, assignee: { id: P.editor.userId, name: 'Eddie' } }, { title: `Borrow button ${stamp}` }] },
      { kind: 'work_items', summary: 'Launch', specId: null, phase: { id: null, name: launch }, items: [{ title: `Pilot street ${stamp}`, assignee: { id: P.viewer.userId, name: 'Vic' } }] },
    ])
    const res = await apply(P.phases, chatId, messageId, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    const [phase] = await phasesNamed(build)
    expect(phase).toBeDefined()
    const made = (res.body.proposal.applied as AgentChatApplied).workItems!
    const rows = (await w.t.admin`select title, phase_id::text as "phaseId", assignee_user_id::text as "assigneeId" from work_items where id = any(${`{${made.map((m) => m.id).join(',')}}`}::uuid[]) order by number`) as Array<{ title: string; phaseId: string | null; assigneeId: string | null }>
    expect(rows).toEqual([
      { title: `Shelf of tools ${stamp}`, phaseId: phase!.id, assigneeId: P.editor.userId },
      { title: `Borrow button ${stamp}`, phaseId: phase!.id, assigneeId: null },
    ])
    // a Viewer may not take work items: Create is refused, and neither the phase nor an item is made
    const refused = await apply(P.phases, chatId, messageId, 'p2')
    expect(refused.status).toBe(400)
    expect(await phasesNamed(launch)).toEqual([])
    expect(await appliedOf(P.phases, chatId, 'p2')).toBeNull()
    // another person's chat (each person sends at most 60 questions a day, and this file asks many): the phase by its
    // name in another case joins its items to it; once deleted, it is made again by its name
    const next = await proposed(P.owner, [
      { kind: 'work_items', summary: 'More build', specId: null, phase: { id: phase!.id, name: build.toUpperCase() }, items: [{ title: `Return reminder ${stamp}` }] },
      { kind: 'work_items', summary: 'Rebuild', specId: null, phase: { id: phase!.id, name: build }, items: [{ title: `Fix the shelf ${stamp}` }] },
    ])
    expect((await apply(P.owner, next.chatId, next.messageId, 'p1')).status).toBe(200)
    expect(await phasesNamed(build)).toEqual([{ id: phase!.id }])
    await w.t.admin`update work_items set phase_id = null where phase_id = ${phase!.id}`
    await w.t.admin`delete from spec_project_phases where id = ${phase!.id}`
    expect((await apply(P.owner, next.chatId, next.messageId, 'p2')).status).toBe(200)
    const again = await phasesNamed(build)
    expect(again).toHaveLength(1)
    expect(again[0]!.id).not.toBe(phase!.id)
  })

  test('QAL: an assignee whose name two people have is neither of them: only an address, or the one of them who may take work items, says who is meant', async () => {
    const people = [P.editor, P.features, P.viewer]
    const before = (await w.t.admin`select id::text as id, display_name as name, primary_email as email from users where id = any(${`{${people.map((p) => p.userId).join(',')}}`}::uuid[])`) as Array<{ id: string; name: string | null; email: string }>
    const name = `Anna Berg ${Date.now().toString(36)}`
    const called = (person: { userId: string }, displayName: string | null) => w.t.admin`update users set display_name = ${displayName} where id = ${person.userId}`
    const named = async (who: string) => {
      const found = await w.t.db.withOrg(A, (tx) => assigneeNamed(tx, projectId, who, P.owner.userId), { userId: P.owner.userId })
      return typeof found === 'string' ? found : found.id
    }
    try {
      // a Viewer of that name cannot be meant
      await called(P.viewer, name)
      expect(await named(name)).toBe('none')
      await called(P.editor, name.toUpperCase())
      expect(await named(name)).toBe(P.editor.userId)
      await called(P.features, name)
      expect([await named(name), await named('anna berg')]).toEqual(['ambiguous', 'ambiguous'])
      expect(await named(before.find((p) => p.id === P.features.userId)!.email)).toBe(P.features.userId)
    } finally {
      for (const p of before) await called({ userId: p.id }, p.name)
    }
  })

  test('BRN-1.3: the answer\'s features created before their parent move under it, in the answer\'s order, when it is created; not one moved or deleted since, one of another answer, or one too deep', async () => {
    const tag = Date.now().toString(36)
    const [shop, cart, search, moved, gone, other, lone] = ['shop', 'cart', 'search', 'moved', 'gone', 'other', 'lone'].map((n) => `${n}-${tag}`) as [string, string, string, string, string, string, string]
    const chain = Array.from({ length: FEATURE_TREE_MAX_DEPTH }, (_, i) => `chain${i + 1}-${tag}`)
    const kid = `kid-${tag}`
    const { chatId, messageId } = await proposed(P.features, [
      documentProposal({ documentType: 'feature', title: 'Cart', name: cart, parent: shop }),
      documentProposal({ documentType: 'feature', title: 'Search', name: search, parent: shop }),
      documentProposal({ documentType: 'feature', title: 'Moved', name: moved, parent: shop }),
      documentProposal({ documentType: 'feature', title: 'Gone', name: gone, parent: shop }),
      documentProposal({ documentType: 'feature', title: 'Other', name: other }),
      documentProposal({ documentType: 'feature', title: 'Shop', name: shop }),
      documentProposal({ documentType: 'feature', title: 'Kid', name: kid, parent: chain.at(-1)! }),
      ...chain.map((name, i) => documentProposal({ documentType: 'feature', title: `Chain ${i + 1}`, name, ...(i > 0 ? { parent: chain[i - 1] } : {}) })),
    ])
    const another = await proposed(P.features, [documentProposal({ documentType: 'feature', title: 'Lone', name: lone, parent: shop })])
    const rows = async () =>
      (await w.t.admin`select d.name, p.name as parent, d.deleted_at is not null as deleted from spec_documents d left join spec_documents p on p.id = d.parent_id
                       where d.project_id = ${projectId} and d.spec_id is null and d.kind = 'feature' and d.name like ${`%-${tag}`} order by d.parent_id nulls first, d.position`) as Array<{ name: string; parent: string | null; deleted: boolean }>
    const parentOf = async (name: string) => (await rows()).find((r) => r.name === name)?.parent

    // children first (search before cart), one of another answer, and the unrelated feature
    for (const p of ['p2', 'p1', 'p3', 'p4', 'p5']) expect((await apply(P.features, chatId, messageId, p)).status).toBe(200)
    expect((await apply(P.features, another.chatId, another.messageId, 'p1')).status).toBe(200)
    // the person moved one under another feature and deleted one before the parent was created
    await w.t.admin`update spec_documents set parent_id = (select id from spec_documents where project_id = ${projectId} and spec_id is null and name = ${other}) where project_id = ${projectId} and spec_id is null and name = ${moved}`
    await w.t.admin`update spec_documents set deleted_at = now() where project_id = ${projectId} and spec_id is null and name = ${gone}`
    for (const name of [cart, search, lone]) expect(await parentOf(name)).toBeNull()

    const made = await apply(P.features, chatId, messageId, 'p6')
    expect([made.status, made.body.proposal.applied.created.name]).toEqual([200, shop])
    // under it in the answer's order (cart, then search); the moved one stays where the person put it, the deleted one
    // is not brought back, and the one of the other answer stays at the top
    expect((await rows()).filter((r) => r.parent === shop).map((r) => r.name)).toEqual([cart, search])
    expect(await parentOf(moved)).toBe(other)
    expect((await rows()).find((r) => r.name === gone)).toEqual({ name: gone, parent: null, deleted: true })
    expect(await parentOf(lone)).toBeNull()
    // each move is in the project's history as a move
    const moves = (await w.t.admin`select count(*)::int as n from spec_activity where project_id = ${projectId} and verb = 'specs.project_document.moved' and object_id = any(select id::text from spec_documents where project_id = ${projectId} and name = any(${`{${cart},${search}}`}::text[]))`) as Array<{ n: number }>
    expect(moves[0]!.n).toBe(2)

    // a child pressed before a parent at the deepest level: the parent is made, the child stays at the top
    expect((await apply(P.features, chatId, messageId, 'p7')).status).toBe(200)
    for (let i = 0; i < chain.length; i++) expect((await apply(P.features, chatId, messageId, `p${8 + i}`)).status).toBe(200)
    expect(await parentOf(chain.at(-1)!)).toBe(chain.at(-2)!)
    expect(await parentOf(kid)).toBeNull()

    // pressed at once (two tabs): the answer's lock puts one after the other, and the child ends under its parent either way
    const pairs = [0, 1, 2].map((round) => [`till${round}-${tag}`, `pay${round}-${tag}`] as const)
    const pairsAnswer = await proposed(
      P.features,
      pairs.flatMap(([till, pay]) => [documentProposal({ documentType: 'feature', title: 'Pay', name: pay, parent: till }), documentProposal({ documentType: 'feature', title: 'Till', name: till })]),
    )
    for (const [round, [till, pay]] of pairs.entries()) {
      const both = await Promise.all([apply(P.features, pairsAnswer.chatId, pairsAnswer.messageId, `p${2 * round + 1}`), apply(P.features, pairsAnswer.chatId, pairsAnswer.messageId, `p${2 * round + 2}`)])
      expect(both.map((r) => r.status)).toEqual([200, 200])
      expect(await parentOf(pay)).toBe(till)
    }
  })

  test('a knowledge note is made with the text as it is; a name taken since is 409 name_taken and the proposal can be pressed again', async () => {
    const title = `Decisions ${Date.now().toString(36)}.md`
    const { chatId, messageId } = await proposed(P.editor, [
      documentProposal({ documentType: 'note', title, name: title, markdown: '# Decisions\n\nTwo steps, emoji ✅ and 日本語.' }),
      documentProposal({ documentType: 'note', title: 'Glossary.md', name: 'Glossary.md', markdown: 'Taken' }),
    ])
    const res = await apply(P.editor, chatId, messageId, 'p1')
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    expect(res.body.proposal.applied.created).toMatchObject({ type: 'note', name: title })
    const [file] = (await w.t.admin`select name, kind, created_by as by from knowledge_files where id = ${res.body.proposal.applied.created.id}`) as Array<Record<string, unknown>>
    expect(file).toEqual({ name: title, kind: 'note', by: P.editor.userId })
    const taken = await apply(P.editor, chatId, messageId, 'p2')
    expect([taken.status, taken.body.error.code]).toEqual([409, 'name_taken'])
    expect(await appliedOf(P.editor, chatId, 'p2')).toBeNull()
  })

  test('KB-4: a note links the work items proposed with it; created after them, each link is the item\'s page, created first it keeps the words; it is an editor document', async () => {
    const tag = Date.now().toString(36)
    const markdown = (title: string) =>
      [`# ${title}`, '', '## Action items', '', '- [Write the sign-up page](proposal:p1/1). Owner: Tom.', '- [Invite the families 👪](proposal:p1/2). Owner: not named.', '', 'Kept: [a page](https://example.test/x).'].join('\n')
    const [place] = (await w.t.admin`select o.slug, p.key from spec_projects p join organizations o on o.id = p.org_id where p.id = ${projectId}`) as Array<{ slug: string; key: string }>
    const noteText = async (fileId: string) => {
      const [row] = (await w.t.admin`select f.document_id as "documentId", d.markdown, d.kind from knowledge_files f left join spec_documents d on d.id = f.document_id where f.id = ${fileId}`) as Array<{ documentId: string | null; markdown: string | null; kind: string | null }>
      return row!
    }
    // the work items first, then the note
    const after = `Planning ${tag}`
    const first = await proposed(P.notes, [
      { kind: 'work_items', summary: 'Track the actions', specId: null, items: [{ title: 'Write the sign-up page' }, { title: 'Invite the families' }] },
      documentProposal({ documentType: 'note', title: after, name: after, markdown: markdown(after) }),
    ])
    const made = await apply(P.notes, first.chatId, first.messageId, 'p1')
    expect(made.status).toBe(200)
    const keys = (made.body.proposal.applied.workItems as Array<{ key: string }>).map((i) => i.key)
    expect(keys).toHaveLength(2)
    const note = await apply(P.notes, first.chatId, first.messageId, 'p2')
    expect([note.status, note.body.error ?? null]).toEqual([200, null])
    const linked = await noteText(note.body.proposal.applied.created.id)
    expect(linked.documentId).not.toBeNull()
    expect(linked.kind).toBe('knowledge')
    const page = (key: string) => `/o/${place!.slug}/specs/${place!.key}/items/${key}`
    expect(linked.markdown).toContain(`[Write the sign-up page (${keys[0]})](${page(keys[0]!)})`)
    expect(linked.markdown).toContain(`[Invite the families 👪 (${keys[1]})](${page(keys[1]!)})`)
    expect(linked.markdown).toContain('[a page](https://example.test/x)')
    expect(linked.markdown).not.toContain('proposal:p1/')
    // the proposal keeps the agent's text as it was proposed
    expect((await detail(P.notes, first.chatId)).messages[1]!.proposals.find((p) => p.id === 'p2')!).toMatchObject({ markdown: markdown(after) })
    // the note first: the words stay, without a link; the work items can still be made afterwards
    const before = `Planning first ${tag}`
    const second = await proposed(P.notes, [
      { kind: 'work_items', summary: 'Track the actions', specId: null, items: [{ title: 'Write the sign-up page' }, { title: 'Invite the families' }] },
      documentProposal({ documentType: 'note', title: before, name: before, markdown: markdown(before) }),
    ])
    const plain = await apply(P.notes, second.chatId, second.messageId, 'p2')
    expect(plain.status).toBe(200)
    const unlinked = await noteText(plain.body.proposal.applied.created.id)
    expect(unlinked.markdown).toContain('- Write the sign-up page. Owner: Tom.')
    expect(unlinked.markdown).toContain('- Invite the families 👪. Owner: not named.')
    expect(unlinked.markdown).not.toContain('proposal:')
    expect((await apply(P.notes, second.chatId, second.messageId, 'p1')).status).toBe(200)
  })

  test('rename: a spec, a project document and a work item get the new title', async () => {
    const [s1, d1, i1] = [await spec('Rename me'), await productDoc('Rename doc'), await item('Rename item')]
    const { chatId, messageId } = await proposed(P.editor, [
      { kind: 'rename', summary: 'r', target: s1, title: 'Renamed spec 🚀' },
      { kind: 'rename', summary: 'r', target: d1, title: 'Renamed document' },
      { kind: 'rename', summary: 'r', target: i1.target, title: 'Renamed item' },
    ])
    for (const id of ['p1', 'p2', 'p3']) expect({ id, status: (await apply(P.editor, chatId, messageId, id)).status }).toEqual({ id, status: 200 })
    expect(((await w.t.admin`select title from specs where id = ${s1.id}`) as Array<{ title: string }>)[0]!.title).toBe('Renamed spec 🚀')
    expect(((await w.t.admin`select title from spec_documents where id = ${d1.id}`) as Array<{ title: string }>)[0]!.title).toBe('Renamed document')
    expect(((await w.t.admin`select title from work_items where id = ${i1.id}`) as Array<{ title: string }>)[0]!.title).toBe('Renamed item')
    expect((await auditRows('specs.agent_chat.proposal_applied', chatId)).map((r) => r.details.target_type)).toEqual(['spec', 'document', 'work_item'])
  })

  test('WLK-6: a feature that a card renames: with specs.full_depth the first line of its page has the new name too, without it only the name', async () => {
    for (const isOn of [true, false]) {
      const [title, name] = isOn ? ['Reserve a tool', 'Reserve tools'] : ['Bring a tool back', 'Bring tools back']
      const id = await inA(async (tx) => (await createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name: `named-${isOn}`, title })).id)
      const { chatId, messageId } = await proposed(P.editor, [{ kind: 'rename', summary: 'r', target: { type: 'document', id, label: title }, title: name }])
      configureAgentChat({ ...env, flagEnabled: (key, ctx) => (key === 'specs.full_depth' ? isOn : env.flagEnabled(key, ctx)) })
      try {
        expect((await apply(P.editor, chatId, messageId, 'p1')).status).toBe(200)
      } finally {
        configureAgentChat(env)
      }
      expect(((await w.t.admin`select title from spec_documents where id = ${id}`) as Array<{ title: string }>)[0]!.title).toBe(name)
      const text = await collab.readLiveDocument(A, id, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind))
      expect(text!.split('\n')[0]).toBe(`# ${isOn ? name : title}`)
    }
  })

  test('move and delete need confirm: without it 409 confirmation_required naming the item and nothing changes; with it, it is done once', async () => {
    const [parent, child, top] = [await item('Parent'), await item('Child'), await item('Top')]
    await inA((tx) => updateWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), top.id, { parent: parent.id }))
    const [gone, doc, sp] = [await item('Delete me'), await productDoc('Delete doc'), await spec('Delete spec')]
    const { chatId, messageId } = await proposed(P.owner, [
      { kind: 'move', summary: 'm', target: child.target, to: parent.target },
      { kind: 'move', summary: 'm', target: top.target, to: null },
      { kind: 'delete', summary: 'd', target: gone.target },
      { kind: 'delete', summary: 'd', target: doc },
      { kind: 'delete', summary: 'd', target: sp },
    ])
    const parentOf = async (id: string): Promise<string | null | undefined> => ((await w.t.admin`select parent_id as p from work_items where id = ${id}`) as Array<{ p: string | null }>)[0]?.p
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      const res = await apply(P.owner, chatId, messageId, id)
      expect([id, res.status, res.body.error.code]).toEqual([id, 409, 'confirmation_required'])
      expect(res.body.error.details.target).toMatchObject({ type: expect.any(String), label: expect.any(String) })
      // confirm must be true itself
      expect((await api.call(P.owner, 'POST', `${chatPath(chatId)}/messages/${messageId}/apply`, { proposalId: id, confirm: false })).status).toBe(400)
    }
    expect([await parentOf(child.id), await parentOf(top.id), await parentOf(gone.id)]).toEqual([null, parent.id, null])
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5']) expect({ id, status: (await apply(P.owner, chatId, messageId, id, true)).status }).toEqual({ id, status: 200 })
    expect([await parentOf(child.id), await parentOf(top.id), await parentOf(gone.id)]).toEqual([parent.id, null, undefined])
    expect(((await w.t.admin`select deleted_at is not null as gone from spec_documents where id = ${doc.id}`) as Array<{ gone: boolean }>)[0]!.gone).toBe(true)
    expect(((await w.t.admin`select deleted_at is not null as gone from specs where id = ${sp.id}`) as Array<{ gone: boolean }>)[0]!.gone).toBe(true)
    for (const id of ['p1', 'p5']) expect((await apply(P.owner, chatId, messageId, id, true)).body.error.code).toBe('proposal_applied')
  })

  test('DOC-2.1: a feature moved on confirm, before a feature there; a move the tree no longer allows is 409 tree_invalid and stays open; only a feature moves; a Viewer may not', async () => {
    const feature = async (title: string): Promise<AgentChatTarget> => {
      const name = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`
      const doc = await inA((tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name, title }))
      return { type: 'document', id: doc.id, label: title }
    }
    const [checkout, payments, saved, search] = [await feature('Checkout'), await feature('Payments'), await feature('Saved cards'), await feature('Search')]
    await w.t.admin`update spec_documents set parent_id = ${checkout.id} where id = ${payments.id}`
    const place = async (id: string) => ((await w.t.admin`select parent_id as "parentId", position from spec_documents where id = ${id}`) as Array<{ parentId: string | null; position: string }>)[0]!
    const { chatId, messageId } = await proposed(P.editor, [
      { kind: 'move', summary: 'Saved cards belong to checkout', target: saved, to: checkout, before: payments },
      // Checkout under Search, then Search under Checkout: the second no longer holds once the first is applied
      { kind: 'move', summary: 'm', target: checkout, to: search },
      { kind: 'move', summary: 'm', target: search, to: checkout },
      // a product document has no place in the tree
      { kind: 'move', summary: 'm', target: await productDoc('Not a feature'), to: null },
    ])
    expect((await apply(P.editor, chatId, messageId, 'p1')).body.error.code).toBe('confirmation_required')
    expect((await place(saved.id)).parentId).toBeNull()
    expect((await apply(P.editor, chatId, messageId, 'p1', true)).status).toBe(200)
    const [s, p] = [await place(saved.id), await place(payments.id)]
    expect(s.parentId).toBe(checkout.id)
    expect(s.position < p.position).toBe(true)
    expect(await appliedOf(P.editor, chatId, 'p1')).toMatchObject({ at: expect.any(String) })
    expect((await apply(P.editor, chatId, messageId, 'p2', true)).status).toBe(200)
    const cycle = await apply(P.editor, chatId, messageId, 'p3', true)
    expect([cycle.status, cycle.body.error.code, cycle.body.error.details.reason]).toEqual([409, 'tree_invalid', 'cycle'])
    expect(await appliedOf(P.editor, chatId, 'p3')).toBeNull()
    expect((await place(search.id)).parentId).toBeNull()
    const notFeature = await apply(P.editor, chatId, messageId, 'p4', true)
    expect([notFeature.status, notFeature.body.error.code]).toEqual([409, 'conflict'])
    // a Viewer's chat proposed it; the Viewer may not move features
    const viewer = await proposed(P.viewer, [{ kind: 'move', summary: 'm', target: search, to: null }])
    expect((await apply(P.viewer, viewer.chatId, viewer.messageId, 'p1', true)).status).toBe(403)
    // the moves are recorded in the project's activity, ids only
    const moved = (await w.t.admin`select object_id as "objectId", data from spec_activity where project_id = ${projectId} and verb = 'specs.project_document.moved' and object_id in (${saved.id}, ${checkout.id}) order by id`) as Array<{ objectId: string; data: Record<string, unknown> }>
    expect(moved.map((m) => [m.objectId, m.data.level])).toEqual([
      [saved.id, 2],
      [checkout.id, 2],
    ])
  })

  test("GRN-5.2: a rename applied: the answer's other proposals naming the item name it by its new title (a work item keeps its key); another answer's do not; a rename refused changes no label", async () => {
    const feature = async (title: string): Promise<AgentChatTarget> => {
      const name = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`
      const doc = await inA((tx) => createProjectDoc(tx, sctx, owner(), projectId, { kind: 'feature', name, title }))
      return { type: 'document', id: doc.id, label: title }
    }
    const [borrowing, loans, reminders] = [await feature('Borrowing'), await feature('Loans'), await feature('Due-date reminders')]
    const task = await item('Send reminders')
    const { chatId, messageId } = await proposed(P.owner, [
      { kind: 'rename', summary: 'Borrowing becomes Lending', target: borrowing, title: 'Lending 🔧 貸出' },
      { kind: 'move', summary: 'Reminders go under Lending', target: reminders, to: borrowing },
      { kind: 'move', summary: 'Loans before Borrowing', target: loans, to: null, before: borrowing },
      { kind: 'delete', summary: 'Borrowing is merged', target: borrowing },
      { kind: 'rename', summary: 'Clearer task', target: task.target, title: 'Remind the day before' },
      { kind: 'move', summary: 'Under itself', target: task.target, to: null },
      { kind: 'rename', summary: 'Loans as well', target: loans, title: 'Loans' },
    ])
    // another answer of the same chat naming Borrowing keeps its words
    const other = await proposed(P.owner, [{ kind: 'delete', summary: 'Borrowing again', target: borrowing }])
    const renamed = await apply(P.owner, chatId, messageId, 'p1')
    expect(renamed.status).toBe(200)
    const labels = (message: { proposals: AgentChatProposal[] }) =>
      message.proposals.map((p) => (p.kind === 'move' ? [p.id, p.target.label, p.to?.label ?? null, p.before?.label ?? null] : 'target' in p ? [p.id, p.target.label] : [p.id]))
    // the answer the apply returns, and the stored one alike
    for (const message of [renamed.body.message, (await detail(P.owner, chatId)).messages.find((m) => m.id === messageId)!]) {
      expect(labels(message)).toEqual([
        ['p1', 'Borrowing'],
        ['p2', 'Due-date reminders', 'Lending 🔧 貸出', null],
        ['p3', 'Loans', null, 'Lending 🔧 貸出'],
        ['p4', 'Lending 🔧 貸出'],
        ['p5', task.target.label],
        ['p6', task.target.label, null, null],
        ['p7', 'Loans'],
      ])
    }
    expect((await detail(P.owner, other.chatId)).messages.at(-1)!.proposals.map((p) => ('target' in p ? p.target.label : null))).toEqual(['Borrowing'])
    // a work item: its key, then the new title
    expect((await apply(P.owner, chatId, messageId, 'p5')).status).toBe(200)
    const after = (await detail(P.owner, chatId)).messages.find((m) => m.id === messageId)!
    expect(labels(after)[5]).toEqual(['p6', `${task.key} Remind the day before`, null, null])
    // the delete's dialog names the feature by its new title
    const asked = await apply(P.owner, chatId, messageId, 'p4')
    expect([asked.status, asked.body.error.code, asked.body.error.details.target.label]).toEqual([409, 'confirmation_required', 'Lending 🔧 貸出'])
    // a rename refused (a Viewer's chat) changes nothing, labels included
    const viewer = await proposed(P.viewer, [
      { kind: 'rename', summary: 'r', target: loans, title: 'Viewer title' },
      { kind: 'delete', summary: 'd', target: loans },
    ])
    expect((await apply(P.viewer, viewer.chatId, viewer.messageId, 'p1')).status).toBe(403)
    expect((await detail(P.viewer, viewer.chatId)).messages.at(-1)!.proposals.map((p) => ('target' in p ? p.target.label : null))).toEqual(['Loans', 'Loans'])
  })

  test('KB-2, KNW-2: a knowledge file filed and a folder or a page moved on confirm, with what is below it; a cycle is 409 tree_invalid and stays open; a target gone is 404; a Viewer may not; the kill switch', async () => {
    const tag = Date.now().toString(36)
    const folder = async (name: string, parentId: string | null = null): Promise<AgentChatTarget> => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into knowledge_folders (id, org_id, project_id, parent_id, name) values (${id}, ${A}, ${projectId}, ${parentId}, ${name})`
      return { type: 'knowledge_folder', id, label: name }
    }
    // a note with its stored version, as an upload leaves it
    const file = async (name: string): Promise<AgentChatTarget> => {
      const id = Bun.randomUUIDv7()
      const objectId = Bun.randomUUIDv7()
      const sha = new Bun.CryptoHasher('sha256').update(name).digest('hex')
      await w.t.admin`
        insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
        values (${objectId}, ${A}, 'knowledge', 'objects', ${`orgs/${A}/knowledge/${objectId}`}, ${`knowledge:${id}`}, ${name}, 'text/markdown', 10, decode(${sha}, 'hex'), 'ready', ${P.owner.userId}, now())`
      await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, status, created_by) values (${id}, ${A}, ${projectId}, ${name}, 'note', 'ready', ${P.owner.userId})`
      await w.t.admin`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by) values (${A}, ${id}, 1, ${objectId}, 'text/markdown', 10, ${sha}, ${P.owner.userId})`
      return { type: 'knowledge_file', id, label: name }
    }
    const folderOf = async (id: string) => ((await w.t.admin`select folder_id as f from knowledge_files where id = ${id}`) as Array<{ f: string | null }>)[0]!.f
    const parentOf = async (id: string) => ((await w.t.admin`select parent_id as p from knowledge_folders where id = ${id}`) as Array<{ p: string | null }>)[0]!.p
    const interviews = await folder(`Interviews ${tag}`)
    const archive = await folder(`Archive ${tag}`)
    const ann = await file(`ann-${tag}.md`)
    const bo = await file(`bo-${tag}.md`)
    const gone = await file(`gone-${tag}.md`)
    const { chatId, messageId } = await proposed(P.editor, [
      { kind: 'move', summary: 'Ann is an interview', target: ann, to: interviews },
      // Interviews into Archive, then Archive into Interviews: the second no longer holds once the first is applied
      { kind: 'move', summary: 'm', target: interviews, to: archive },
      { kind: 'move', summary: 'm', target: archive, to: interviews },
      { kind: 'move', summary: 'm', target: ann, to: null },
      { kind: 'move', summary: 'm', target: gone, to: interviews },
      // a knowledge file is moved, never renamed or deleted, this way
      { kind: 'rename', summary: 'r', target: bo, title: 'Renamed' },
    ])
    // the dialog names the file: without confirm nothing moves
    const unconfirmed = await apply(P.editor, chatId, messageId, 'p1')
    expect([unconfirmed.status, unconfirmed.body.error.code, unconfirmed.body.error.details.target]).toEqual([409, 'confirmation_required', ann])
    expect(await folderOf(ann.id)).toBeNull()
    expect((await apply(P.editor, chatId, messageId, 'p1', true)).status).toBe(200)
    expect(await folderOf(ann.id)).toBe(interviews.id)
    expect(await appliedOf(P.editor, chatId, 'p1')).toMatchObject({ at: expect.any(String) })
    // once only
    expect((await apply(P.editor, chatId, messageId, 'p1', true)).body.error.code).toBe('proposal_applied')
    expect((await apply(P.editor, chatId, messageId, 'p2', true)).status).toBe(200)
    expect(await parentOf(interviews.id)).toBe(archive.id)
    const cycle = await apply(P.editor, chatId, messageId, 'p3', true)
    expect([cycle.status, cycle.body.error.code, cycle.body.error.details.reason]).toEqual([409, 'tree_invalid', 'cycle'])
    expect(await appliedOf(P.editor, chatId, 'p3')).toBeNull()
    expect(await parentOf(archive.id)).toBeNull()
    // out of every folder
    expect((await apply(P.editor, chatId, messageId, 'p4', true)).status).toBe(200)
    expect(await folderOf(ann.id)).toBeNull()
    // deleted since the agent proposed it
    await w.t.admin`update knowledge_files set status = 'deleted' where id = ${gone.id}`
    const missing = await apply(P.editor, chatId, messageId, 'p5', true)
    expect([missing.status, missing.body.error.code]).toEqual([404, 'not_found'])
    expect(await appliedOf(P.editor, chatId, 'p5')).toBeNull()
    const renamed = await apply(P.editor, chatId, messageId, 'p6')
    expect([renamed.status, renamed.body.error.code]).toEqual([409, 'conflict'])
    // the moves are in the project's activity (ids only)
    const activity = (await w.t.admin`select verb, object_id as "objectId" from spec_activity where project_id = ${projectId} and object_id in (${ann.id}, ${interviews.id}) and verb in ('specs.knowledge.file_filed', 'specs.knowledge.folder_moved') order by id`) as Array<{ verb: string; objectId: string }>
    expect(activity.map((a) => [a.verb, a.objectId])).toEqual([
      ['specs.knowledge.file_filed', ann.id],
      ['specs.knowledge.folder_moved', interviews.id],
      ['specs.knowledge.file_filed', ann.id],
    ])
    // a Viewer's chat proposed it; a Viewer may not manage the project's knowledge
    const viewer = await proposed(P.viewer, [{ kind: 'move', summary: 'm', target: bo, to: interviews }])
    expect((await apply(P.viewer, viewer.chatId, viewer.messageId, 'p1', true)).status).toBe(403)
    expect(await folderOf(bo.id)).toBeNull()
    // the kill switch: 403 feature_disabled and the proposal stays open; on again, it applies
    const later = await proposed(P.owner, [{ kind: 'move', summary: 'm', target: bo, to: interviews }])
    flag.folders = false
    try {
      const off = await apply(P.owner, later.chatId, later.messageId, 'p1', true)
      expect([off.status, off.body.error.code, off.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'specs.knowledge_folders' }])
      expect(await appliedOf(P.owner, later.chatId, 'p1')).toBeNull()
    } finally {
      flag.folders = true
    }
    expect((await apply(P.owner, later.chatId, later.messageId, 'p1', true)).status).toBe(200)
    expect(await folderOf(bo.id)).toBe(interviews.id)

    // KNW-2: a page goes with what is below it, and is still the page of its folder
    const [research, below, ideas] = [await file(`research-${tag}`), await file(`below-${tag}`), await folder(`research-${tag}`)]
    await w.t.admin`update knowledge_files set folder_id = ${ideas.id} where id in (${research.id}, ${below.id})`
    await w.t.admin`update knowledge_folders set page_id = ${research.id} where id = ${ideas.id}`
    const whole = await proposed(P.editor, [
      { kind: 'move', summary: 'm', target: research, to: archive },
      // what is below it by then
      { kind: 'move', summary: 'm', target: archive, to: ideas },
      { kind: 'move', summary: 'm', target: research, to: null },
    ])
    expect((await apply(P.editor, whole.chatId, whole.messageId, 'p1', true)).status).toBe(200)
    expect([await parentOf(ideas.id), await folderOf(research.id), await folderOf(below.id)]).toEqual([archive.id, ideas.id, ideas.id])
    const own = await apply(P.editor, whole.chatId, whole.messageId, 'p2', true)
    expect([own.status, own.body.error.details.reason]).toEqual([409, 'cycle'])
    expect((await apply(P.editor, whole.chatId, whole.messageId, 'p3', true)).status).toBe(200)
    expect([await parentOf(ideas.id), await folderOf(below.id)]).toEqual([null, ideas.id])
    expect([...(await w.t.admin`select page_id from knowledge_folders where id = ${ideas.id}`)]).toEqual([{ page_id: research.id }])

    // what is below a page that became one for some people only since the agent proposed it: others could open it where it would go
    const out = await proposed(P.editor, [{ kind: 'move', summary: 'm', target: below, to: null }])
    const listId = Bun.randomUUIDv7()
    await w.t.admin`insert into demand_lists (id, org_id, project_id, name, kind, is_limited, file_ids) select ${listId}, org_id, project_id, ${`Closed ${tag}`}, 'contract', true, array[id] from knowledge_files where id = ${research.id}`
    await w.t.admin`insert into demand_list_members (org_id, list_id, user_id) select org_id, ${listId}, ${P.editor.userId} from knowledge_files where id = ${research.id}`
    const asked = await apply(P.editor, out.chatId, out.messageId, 'p1', true)
    expect([asked.status, asked.body.error.details.reason, await folderOf(below.id)]).toEqual([409, 'would_open', ideas.id])
  })

  test("the agent's comment: deleted on confirm, leaving \"Comment deleted\"; another person's comment cannot be named", async () => {
    let commentId = ''
    const { chatId, messageId } = await proposed(P.editor, [], {
      before: async (t) => {
        const view = await createThread(env.comments!, { userId: P.editor.userId, source: 'agent', sourceDetails: { agentChatId: t.chatId, agentChatMessageId: t.messageId } }, A, docId, { anchor: { type: 'document' }, body: 'A comment I should not have made' })
        commentId = view.comments[0]!.id
        await w.t.db.withOrg(A, (tx) => addTurnProposal(tx, t.messageId, { kind: 'delete', summary: 'Wrong comment', target: { type: 'comment', id: commentId, label: 'A comment I should not have made' } }), { userId: P.editor.userId })
      },
    })
    expect((await apply(P.editor, chatId, messageId, 'p1')).body.error.code).toBe('confirmation_required')
    const res = await apply(P.editor, chatId, messageId, 'p1', true)
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    const [row] = (await w.t.admin`select body, deleted_at is not null as gone from spec_comments where id = ${commentId}`) as Array<{ body: string; gone: boolean }>
    expect(row).toEqual({ body: '', gone: true })
    // a comment of another person is not the editor's to delete, even when a proposal names it: 404, and it stays open
    const other = await createThread(env.comments!, { userId: P.editor2.userId, source: 'agent', sourceDetails: { agentChatId: chatId, agentChatMessageId: messageId } }, A, docId, { anchor: { type: 'document' }, body: 'Editor two' })
    const second = await proposed(P.editor, [{ kind: 'delete', summary: 'x', target: { type: 'comment', id: other.comments[0]!.id, label: 'Editor two' } }])
    expect((await apply(P.editor, second.chatId, second.messageId, 'p1', true)).status).toBe(404)
    expect(await appliedOf(P.editor, second.chatId, 'p1')).toBeNull()
  })

  test("the person's rights when they press: an Editor cannot delete a spec or an item, a Viewer cannot rename; 403 and the proposal stays open", async () => {
    const [sp, it] = [await spec('Kept'), await item('Kept item')]
    const editor = await proposed(P.editor, [
      { kind: 'delete', summary: 'd', target: sp },
      { kind: 'delete', summary: 'd', target: it.target },
      documentProposal({ documentType: 'product', title: 'Viewer doc', name: `viewer-${Date.now().toString(36)}` }),
    ])
    for (const id of ['p1', 'p2']) expect({ id, status: (await apply(P.editor, editor.chatId, editor.messageId, id, true)).status }).toEqual({ id, status: 403 })
    const viewer = await proposed(P.viewer, [{ kind: 'rename', summary: 'r', target: it.target, title: 'Viewer title' }, documentProposal({ documentType: 'product', title: 'Viewer doc', name: `viewer-${Date.now().toString(36)}` }), { kind: 'move', summary: 'm', target: it.target, to: null }])
    for (const [id, confirm] of [['p1', false], ['p2', false], ['p3', true]] as const) expect({ id, status: (await apply(P.viewer, viewer.chatId, viewer.messageId, id, confirm)).status }).toEqual({ id, status: 403 })
    expect((await detail(P.viewer, viewer.chatId)).messages[1]!.proposals.map((p) => p.applied)).toEqual([null, null, null])
    expect(((await w.t.admin`select deleted_at from specs where id = ${sp.id}`) as Array<{ deleted_at: Date | null }>)[0]!.deleted_at).toBeNull()
    expect(((await w.t.admin`select title from work_items where id = ${it.id}`) as Array<{ title: string }>)[0]!.title).toBe('Kept item')
  })

  test('a rename or a deletion is about the thing as the card shows it: another name since, a changed item or other words of a comment refuse it, and nothing is changed', async () => {
    const [sp, doc, it, gone] = [await spec('Checkout'), await productDoc('Prices'), await item('Ask for the size'), await item('To delete')]
    const versionOf = async (id: string) => ((await w.t.admin`select version from work_items where id = ${id}`) as Array<{ version: number }>)[0]!.version
    const { chatId, messageId } = await proposed(P.owner, [
      { kind: 'rename', summary: 'r', target: sp, title: 'Pay' },
      { kind: 'rename', summary: 'r', target: doc, title: 'What it costs' },
      { kind: 'rename', summary: 'r', target: it.target, title: 'Ask for size and colour' },
      { kind: 'delete', summary: 'd', target: sp },
      { kind: 'delete', summary: 'd', target: doc },
      { kind: 'delete', summary: 'd', target: gone.target, version: await versionOf(gone.id) },
    ])
    // a colleague gives them other names meanwhile
    const wctx = { audit: w.deps.auditSink, now: () => w.clock.now }
    await inA(async (tx) => {
      await updateSpec(tx, sctx, owner(), sp.id, { title: 'Checkout and "payment" 💶' })
      await updateProjectDoc(tx, sctx, owner(), doc.id, { title: 'Price list' })
      await updateWorkItem(tx, wctx, owner(), it.id, { title: 'Ask for the size first' })
      await updateWorkItem(tx, wctx, owner(), gone.id, { description: { purpose: 'Somebody found out what it is for.' } })
    })
    const refusals = []
    for (const id of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']) {
      const res = await apply(P.owner, chatId, messageId, id, true)
      refusals.push([id, res.status, res.body.error?.code, res.body.error?.details])
      expect(await appliedOf(P.owner, chatId, id)).toBeNull()
    }
    expect(refusals).toEqual([
      ['p1', 409, 'conflict', { reason: 'renamed', name: 'Checkout and "payment" 💶' }],
      ['p2', 409, 'conflict', { reason: 'renamed', name: 'Price list' }],
      ['p3', 409, 'conflict', { reason: 'renamed', name: 'Ask for the size first' }],
      ['p4', 409, 'conflict', { reason: 'renamed', name: 'Checkout and "payment" 💶' }],
      ['p5', 409, 'conflict', { reason: 'renamed', name: 'Price list' }],
      ['p6', 409, 'version_conflict', { item: gone.key, version: await versionOf(gone.id) }],
    ])
    expect(((await w.t.admin`select title from specs where id = ${sp.id} and deleted_at is null`) as Array<{ title: string }>).map((r) => r.title)).toEqual(['Checkout and "payment" 💶'])
    expect(((await w.t.admin`select title from work_items where id = any(${`{${it.id},${gone.id}}`}::uuid[]) order by number`) as Array<{ title: string }>).map((r) => r.title)).toEqual(['Ask for the size first', 'To delete'])

    // the name that the card would give is there already: done, not refused
    await inA((tx) => updateWorkItem(tx, wctx, owner(), it.id, { title: 'Ask for size and colour' }))
    expect((await apply(P.owner, chatId, messageId, 'p3')).status).toBe(200)
    // two names to choose from in one answer: a person may try the one, then the other
    const names = await proposed(P.owner, [
      { kind: 'rename', summary: 'r', target: doc, title: 'Prices and taxes' },
      { kind: 'rename', summary: 'r', target: doc, title: 'Prices' },
    ].map((p) => ({ ...p, target: { ...doc, label: 'Price list' } }) as NewAgentChatProposal))
    for (const id of ['p1', 'p2']) expect([id, (await apply(P.owner, names.chatId, names.messageId, id)).status]).toEqual([id, 200])
    expect(((await w.t.admin`select title from spec_documents where id = ${doc.id}`) as Array<{ title: string }>)[0]!.title).toBe('Prices')
    // a card from before the version was kept, and one of an item that nobody touched
    const old = await proposed(P.owner, [{ kind: 'delete', summary: 'd', target: gone.target }, { kind: 'delete', summary: 'd', target: { ...it.target, label: `${it.key} Ask for size and colour` }, version: await versionOf(it.id) }])
    for (const id of ['p1', 'p2']) expect([id, (await apply(P.owner, old.chatId, old.messageId, id, true)).status]).toEqual([id, 200])
    expect(await w.t.admin`select id from work_items where id = any(${`{${it.id},${gone.id}}`}::uuid[])`).toHaveLength(0)

    // a comment that says something else by now is not the one on the card
    const thread = await createThread(env.comments!, { userId: P.editor.userId, source: 'agent', sourceDetails: { agentChatId: chatId, agentChatMessageId: messageId } }, A, docId, { anchor: { type: 'document' }, body: 'The time limit is missing' })
    const comment = thread.comments[0]!.id
    const del = await proposed(P.editor, [{ kind: 'delete', summary: 'Wrong', target: { type: 'comment', id: comment, label: 'The time limit is missing' } }])
    await w.t.admin`update spec_comments set body = 'The time limit is missing, and who sets it' where id = ${comment}`
    const stale = await apply(P.editor, del.chatId, del.messageId, 'p1', true)
    expect([stale.status, stale.body.error.code]).toEqual([409, 'stale'])
    expect(await appliedOf(P.editor, del.chatId, 'p1')).toBeNull()
    expect(((await w.t.admin`select deleted_at from spec_comments where id = ${comment}`) as Array<{ deleted_at: Date | null }>)[0]!.deleted_at).toBeNull()
  })

  test('a target gone before the press is 404 and the proposal stays open; two presses at once make one change', async () => {
    const it = await item('Soon gone')
    const { chatId, messageId } = await proposed(P.owner, [
      { kind: 'rename', summary: 'r', target: it.target, title: 'Too late' },
      documentProposal({ documentType: 'product', title: 'Twice', name: `twice-${Date.now().toString(36)}` }),
    ])
    await w.t.admin`delete from work_items where id = ${it.id}`
    expect((await apply(P.owner, chatId, messageId, 'p1')).status).toBe(404)
    expect(await appliedOf(P.owner, chatId, 'p1')).toBeNull()
    const both = await Promise.all([apply(P.owner, chatId, messageId, 'p2'), apply(P.owner, chatId, messageId, 'p2')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(((await w.t.admin`select count(*)::int as n from spec_documents where project_id = ${projectId} and title = 'Twice'`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  // ── WI-1: items extracted from a document ──

  /** The design of a new spec of the chat's project. */
  async function designOf(name: string): Promise<{ specId: string; designId: string }> {
    const made = await inA((tx) => createSpec(tx, sctx, owner(), projectId, { name: `${name} ${Date.now().toString(36)}`, type: 'feature' }))
    return { specId: made.spec.id, designId: made.documents.find((d) => d.kind === 'design')!.id }
  }

  const extracted = (specIdOf: string, designId: string, titles: string[]): NewAgentChatProposal => ({
    kind: 'work_items',
    summary: 'Items from the design',
    specId: specIdOf,
    source: { documentId: designId, title: 'Checkout: Design' },
    items: titles.map((title) => ({ title, purpose: `Why ${title}.`, acceptance: [`${title} is checked`, 'Its tests pass'], outOfScope: 'The other parts.', type: 'feature' as const })),
  })

  /** The items of the project linked to the document, with their three parts and spec. */
  const linkedRows = async (documentId: string) =>
    (await w.t.admin`
      select w.title, w.purpose, w.acceptance, w.out_of_scope as "outOfScope", w.spec_id as "specId", cl.created_by as "linkedBy"
      from work_item_context_links cl join work_items w on w.id = cl.item_id
      where cl.document_id = ${documentId} and cl.kind = 'document' order by w.number`) as Array<Record<string, unknown>>

  test('WI-1 criterion 2: Create makes each item in the spec with its purpose, acceptance and out of scope, linked to the design by the person', async () => {
    const { specId: sid, designId } = await designOf('Checkout')
    const titles = ['Show the cart summary', 'Check the shipping address', 'Take card payments', 'Record the order', 'Send the confirmation email', 'List past orders']
    const { chatId, messageId, message } = await proposed(P.extract, [extracted(sid, designId, titles)])
    expect(message.proposals[0]).toMatchObject({ kind: 'work_items', source: { documentId: designId, title: 'Checkout: Design' }, applied: null })
    // nothing exists before Create
    expect(await linkedRows(designId)).toEqual([])
    const res = await apply(P.extract, chatId, messageId, 'p1')
    expect(res.status).toBe(200)
    const applied = await appliedOf(P.extract, chatId, 'p1')
    expect(applied!.workItems).toHaveLength(6)
    expect(applied!.duplicates).toBeUndefined()
    const rows = await linkedRows(designId)
    expect(rows).toEqual(
      titles.map((title) => ({ title, purpose: `Why ${title}.`, acceptance: [`${title} is checked`, 'Its tests pass'], outOfScope: 'The other parts.', specId: sid, linkedBy: P.extract.userId })),
    )
    // the Context shows the link on each item's page
    const ctx = await api.call(P.extract, 'GET', `/api/v1/orgs/${A}/work-items/${applied!.workItems![0]!.key}/context`)
    expect(ctx.status).toBe(200)
    expect(ctx.body.links).toEqual([expect.objectContaining({ kind: 'document', targetId: designId })])
  })

  test("Create gives each item the criteria its proposal names, so its task covers them; a proposal without them, or for the backlog, gives none", async () => {
    const { specId: sid, designId } = await designOf('Covered')
    const base = extracted(sid, designId, ['Refuse old links', 'Set the service up']) as Extract<NewAgentChatProposal, { kind: 'work_items' }>
    const inSpec: NewAgentChatProposal = { ...base, items: base.items.map((i, n) => (n === 0 ? { ...i, criteria: ['1.1', '2.3'] } : i)) }
    const backlog: NewAgentChatProposal = { kind: 'work_items', summary: 's', specId: null, items: [{ title: `Backlog ${sid}`, criteria: ['1.1'] }] }
    const { chatId, messageId } = await proposed(P.extract, [inSpec, backlog])
    for (const id of ['p1', 'p2']) expect((await apply(P.extract, chatId, messageId, id)).status).toBe(200)
    const made = [...(await appliedOf(P.extract, chatId, 'p1'))!.workItems!, ...(await appliedOf(P.extract, chatId, 'p2'))!.workItems!]
    const kept = await Promise.all(made.map(async (item) => (await api.call(P.extract, 'GET', `/api/v1/orgs/${A}/work-items/${item.key}`)).body.requirementIds))
    expect(kept).toEqual([['1.1', '2.3'], [], []])
  })

  test('SCP-11: Create makes no item of a requirement the team left out since the proposal, and none of the others of that card', async () => {
    const { specId: sid, designId } = await designOf('Left out')
    const base = extracted(sid, designId, ['Keep the shares exact', 'Remind the leader']) as Extract<NewAgentChatProposal, { kind: 'work_items' }>
    const { chatId, messageId } = await proposed(P.extract, [{ ...base, items: base.items.map((i, n) => ({ ...i, criteria: [n === 0 ? '1.1' : '2.1'] })) }])
    const requirements = (await w.t.admin`select id, project_id as "projectId" from spec_documents where spec_id = ${sid} and kind = 'requirements'`)[0] as { id: string; projectId: string }
    await w.t.admin`insert into requirement_scope (id, org_id, project_id, document_id, anchor, anchor_text, importance, decided_by, decided_at) values (${Bun.randomUUIDv7()}, ${A}, ${requirements.projectId}, ${requirements.id}, '2', 'Remind the leader', 'not_now', ${P.extract.userId}, now())`
    const refused = await apply(P.extract, chatId, messageId, 'p1')
    expect({ status: refused.status, code: refused.body.error?.code }).toEqual({ status: 409, code: 'requirement_not_now' })
    expect(await linkedRows(designId)).toEqual([])
    // wanted again: the same card makes both
    await w.t.admin`update requirement_scope set importance = 'must' where document_id = ${requirements.id}`
    expect((await apply(P.extract, chatId, messageId, 'p1')).status).toBe(200)
    expect((await linkedRows(designId)).map((r) => r.title)).toEqual(['Keep the shares exact', 'Remind the leader'])
  })

  test('BRN-6: Create links each imported item to its ticket, a web address of the item added by the person; an item without a link has none', async () => {
    const { specId: sid, designId } = await designOf('Imported')
    const base = extracted(sid, designId, ["Keep a guest's cart for 30 days", 'Pay with a saved card', 'Write the import notes']) as Extract<NewAgentChatProposal, { kind: 'work_items' }>
    const tickets = [{ url: 'https://acme-shop.atlassian.net/browse/SHOP-27', title: 'SHOP-27' }, { url: 'https://acme-shop.atlassian.net/browse/SHOP-40' }]
    const proposal = { ...base, items: base.items.map((i, n) => (tickets[n] ? { ...i, link: tickets[n] } : i)) }
    const { chatId, messageId } = await proposed(P.extract, [proposal])
    expect((await apply(P.extract, chatId, messageId, 'p1')).status).toBe(200)
    const made = (await appliedOf(P.extract, chatId, 'p1'))!.workItems!
    expect(made).toHaveLength(3)
    const links = async (itemId: string) =>
      (await w.t.admin`select kind, ref, origin, created_by as "createdBy" from work_item_links where item_id = ${itemId} and unlinked_at is null order by created_at`) as Array<{ kind: string; ref: { url: string; title: string | null }; origin: string; createdBy: string }>
    expect(await links(made[0]!.id)).toEqual([{ kind: 'external', ref: { url: 'https://acme-shop.atlassian.net/browse/SHOP-27', title: 'SHOP-27' }, origin: 'manual', createdBy: P.extract.userId }])
    expect(await links(made[1]!.id)).toEqual([{ kind: 'external', ref: { url: 'https://acme-shop.atlassian.net/browse/SHOP-40', title: null }, origin: 'manual', createdBy: P.extract.userId }])
    expect(await links(made[2]!.id)).toEqual([])
    // the item's page lists it as a web address; its history names the address
    const page = await api.call(P.extract, 'GET', `/api/v1/orgs/${A}/work-items/${made[0]!.key}`)
    expect(page.status).toBe(200)
    expect(page.body.links).toEqual([expect.objectContaining({ kind: 'external', ref: { url: 'https://acme-shop.atlassian.net/browse/SHOP-27', title: 'SHOP-27' } })])
    const history = (await api.call(P.extract, 'GET', `/api/v1/orgs/${A}/work-items/${made[0]!.key}/events`)).body.items.filter((e: { field: string }) => e.field === 'links')
    expect(history.map((e: { new: unknown }) => e.new)).toEqual([{ kind: 'external', url: 'https://acme-shop.atlassian.net/browse/SHOP-27' }])
  })

  test('WI-1, the duplicate rule on Create: an item linked to the design with the title by now is left out and named; a proposal of only such items creates nothing', async () => {
    const { specId: sid, designId } = await designOf('Discounts')
    const first = await proposed(P.extract, [extracted(sid, designId, ['Accept discount codes', 'Show the discount'])])
    const second = await proposed(P.extract2, [extracted(sid, designId, ['  ACCEPT discount   codes', 'Refuse unknown codes']), extracted(sid, designId, ['Show the discount'])])
    expect((await apply(P.extract, first.chatId, first.messageId, 'p1')).status).toBe(200)
    const made = (await appliedOf(P.extract, first.chatId, 'p1'))!.workItems!
    expect((await apply(P.extract2, second.chatId, second.messageId, 'p1')).status).toBe(200)
    const partly = await appliedOf(P.extract2, second.chatId, 'p1')
    expect(partly!.workItems!.map((x) => x.key)).toHaveLength(1)
    expect(partly!.duplicates).toEqual([{ key: made[0]!.key, title: '  ACCEPT discount   codes' }])
    expect((await apply(P.extract2, second.chatId, second.messageId, 'p2')).status).toBe(200)
    expect(await appliedOf(P.extract2, second.chatId, 'p2')).toMatchObject({ workItems: [], duplicates: [{ key: made[1]!.key, title: 'Show the discount' }] })
    expect((await linkedRows(designId)).map((r) => r.title)).toEqual(['Accept discount codes', 'Show the discount', 'Refuse unknown codes'])
    // a Canceled item no longer counts
    await w.t.admin`update work_items set status = 'canceled' where id = ${made[1]!.id}`
    const third = await proposed(P.extract, [extracted(sid, designId, ['Show the discount'])])
    expect((await apply(P.extract, third.chatId, third.messageId, 'p1')).status).toBe(200)
    expect((await appliedOf(P.extract, third.chatId, 'p1'))!.workItems).toHaveLength(1)
  })

  test('items the agent proposes again in one chat are not made twice: what an earlier card made for the same spec is left out and named; another chat, or another spec, still makes its own', async () => {
    const { specId: sid } = await designOf('Water notices')
    const other = await designOf('Water notices by post')
    const items = (specIdOf: string, titles: string[]): NewAgentChatProposal => ({ kind: 'work_items', summary: 'The work', specId: specIdOf, items: titles.map((title) => ({ title, type: 'feature' as const })) })
    const { chatId, messageId } = await proposed(P.extract, [items(sid, ['Build the service', 'Send the notices']), items(sid, ['build  the Service', 'Send the notices', 'Remind people']), items(other.specId, ['Build the service'])])
    expect((await apply(P.extract, chatId, messageId, 'p1')).status).toBe(200)
    const made = (await appliedOf(P.extract, chatId, 'p1'))!.workItems!
    expect(made).toHaveLength(2)
    expect((await apply(P.extract, chatId, messageId, 'p2')).status).toBe(200)
    const again = await appliedOf(P.extract, chatId, 'p2')
    expect(again!.workItems).toHaveLength(1)
    expect(again!.duplicates).toEqual([{ key: made[0]!.key, title: 'build  the Service' }, { key: made[1]!.key, title: 'Send the notices' }])
    expect((await apply(P.extract, chatId, messageId, 'p3')).status).toBe(200)
    expect((await appliedOf(P.extract, chatId, 'p3'))!.workItems).toHaveLength(1)
    const elsewhere = await proposed(P.extract, [items(sid, ['Build the service'])])
    expect((await apply(P.extract, elsewhere.chatId, elsewhere.messageId, 'p1')).status).toBe(200)
    expect((await appliedOf(P.extract, elsewhere.chatId, 'p1'))!.workItems).toHaveLength(1)
  })

  test("what the approval of the spec's plan made of its tasks since the proposal is not made twice: Create leaves it out and names its item", async () => {
    const { specId: sid } = await designOf('Planned meanwhile')
    const items: NewAgentChatProposal = { kind: 'work_items', summary: 'The work', specId: sid, phase: { id: null, name: 'Build' }, items: [{ title: 'Keep the state in one file (internal/state)' }, { title: 'Write the guide' }] }
    const { chatId, messageId } = await proposed(P.extract, [items])
    const planned = await inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), projectId, { title: 'Keep the state in one file (`internal/state`)', specId: sid }, { source: 'tasks_md' }))
    expect((await apply(P.extract, chatId, messageId, 'p1')).status).toBe(200)
    const applied = await appliedOf(P.extract, chatId, 'p1')
    expect(applied!.workItems).toHaveLength(1)
    expect(applied!.duplicates).toEqual([{ key: keyOf(planned), title: 'Keep the state in one file (internal/state)' }])
    expect(((await w.t.admin`select title from work_items where spec_id = ${sid} order by number`) as Array<{ title: string }>).map((r) => r.title)).toEqual(['Keep the state in one file (`internal/state`)', 'Write the guide'])
  })

  test('WI-1: Create in two chats at once with the same item from one design makes it once; the later names it as left out', async () => {
    const { specId: sid, designId } = await designOf('Race')
    const one = await proposed(P.extract, [extracted(sid, designId, ['Pay with a gift card', 'Show the receipt'])])
    const two = await proposed(P.extract2, [extracted(sid, designId, ['PAY with a gift card'])])
    const both = await Promise.all([apply(P.extract, one.chatId, one.messageId, 'p1'), apply(P.extract2, two.chatId, two.messageId, 'p1')])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    const rows = await linkedRows(designId)
    expect(rows.filter((r) => String(r.title).toLowerCase() === 'pay with a gift card')).toHaveLength(1)
    const applied = [await appliedOf(P.extract, one.chatId, 'p1'), await appliedOf(P.extract2, two.chatId, 'p1')]
    // whichever went second left the gift card out and named the first's item
    expect(applied.flatMap((a) => a!.duplicates ?? []).map((d) => d.title.toLowerCase())).toEqual(['pay with a gift card'])
    expect(applied.reduce((n, a) => n + a!.workItems!.length, 0)).toBe(2)
  })

  test('WI-1: two presses at once make the items once; a design deleted meanwhile is 404 and creates nothing; a viewer is refused', async () => {
    const { specId: sid, designId } = await designOf('Twice')
    const { chatId, messageId } = await proposed(P.extract, [extracted(sid, designId, ['Make it once'])])
    const both = await Promise.all([apply(P.extract, chatId, messageId, 'p1'), apply(P.extract, chatId, messageId, 'p1')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await linkedRows(designId)).map((r) => r.title)).toEqual(['Make it once'])

    const gone = await designOf('Gone')
    const late = await proposed(P.extract, [extracted(gone.specId, gone.designId, ['Never made'])])
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${gone.designId}`
    const refused = await apply(P.extract, late.chatId, late.messageId, 'p1')
    expect(refused.status).toBe(404)
    expect(refused.body.error.message).toBe('The document these work items come from was deleted, or you cannot open it any more.')
    expect(await appliedOf(P.extract, late.chatId, 'p1')).toBeNull()
    expect(((await w.t.admin`select count(*)::int as n from work_items where title = 'Never made'`) as Array<{ n: number }>)[0]!.n).toBe(0)

    const mine = await designOf('Viewer')
    const viewers = await proposed(P.viewer, [extracted(mine.specId, mine.designId, ['Not for viewers'])])
    expect((await apply(P.viewer, viewers.chatId, viewers.messageId, 'p1')).status).toBe(403)
    expect(await linkedRows(mine.designId)).toEqual([])
  })

  // ── WI-2: the planning skills' work item changes ──

  type ItemChanges = Extract<NewAgentChatProposal, { kind: 'work_item_changes' }>
  type Planned = { id: string; key: string; title: string }

  /** Phases of the chat's project, named with a stamp of their own (positions 101, 102, …: after any other). */
  async function phasesOf(...names: string[]): Promise<Array<{ id: string; name: string }>> {
    const stamp = Date.now().toString(36)
    const out: Array<{ id: string; name: string }> = []
    for (const [i, base] of names.entries()) {
      const id = Bun.randomUUIDv7()
      const name = `${base} ${stamp}`
      await w.t.admin`insert into spec_project_phases (id, org_id, project_id, name, position) values (${id}, ${A}, ${projectId}, ${name}, ${100 + out.length + i})`
      out.push({ id, name })
    }
    return out
  }

  /** A work item of the chat's project, in `phaseId` when given, as the planning tools label it. */
  async function planned(title: string, phaseId?: string): Promise<Planned> {
    const row = await inA((tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), projectId, { title: `${title} ${Date.now().toString(36)}`, ...(phaseId ? { phaseId } : {}) }))
    return { id: row.id, key: keyOf(row), title: row.title }
  }
  const waitsOn = (item: Planned, on: Planned) =>
    w.t.admin`insert into work_item_dependencies (org_id, project_id, item_id, waits_for_id, origin, created_by) values (${A}, ${projectId}, ${item.id}, ${on.id}, 'record', ${P.owner.userId})`
  const rowOf = async (it: Planned) =>
    ((await w.t.admin`select phase_id as "phaseId", status, version from work_items where id = ${it.id}`) as Array<{ phaseId: string | null; status: string; version: number }>)[0]!
  const notesOf = async (it: Planned) =>
    ((await w.t.admin`select body, source, author_user_id as author from work_item_comments where item_id = ${it.id} order by created_at, id`) as Array<{ body: string; source: string; author: string }>)
  const label = (it: Planned) => ({ id: it.id, key: it.key, title: it.title })
  const changesOf = async (list: Array<{ it: Planned; phase?: { id: string; name: string } | null; cancel?: true; duplicateOf?: Planned }>, summary = 'Plan the items'): Promise<ItemChanges> => ({
    kind: 'work_item_changes',
    summary,
    changes: await Promise.all(
      list.map(async (c) => ({
        item: label(c.it),
        version: (await rowOf(c.it)).version,
        ...(c.phase !== undefined ? { phase: c.phase } : {}),
        ...(c.cancel ? { cancel: true as const } : {}),
        ...(c.duplicateOf ? { duplicateOf: label(c.duplicateOf) } : {}),
        reason: `Because of ${c.it.key}.`,
      })),
    ),
  })

  test('WI-2: Apply changes sets the phases with the bulk edit, cancels, and merges with a note in both discussions, as the person, once', async () => {
    const [found, core] = await phasesOf('Foundations', 'Core reading')
    const a = await planned('Schema')
    const b = await planned('Reader', found!.id)
    const c2 = await planned('Old idea', core!.id)
    const dup = await planned('Sign in with email')
    const kept = await planned('Email sign-in')
    const gone = await planned('Dark mode')
    const p = await changesOf([{ it: a, phase: found! }, { it: b, phase: core! }, { it: c2, phase: null }, { it: dup, cancel: true, duplicateOf: kept }, { it: gone, cancel: true }])
    const { chatId, messageId, message } = await proposed(P.plan, [p])
    expect(message.proposals[0]).toMatchObject({ kind: 'work_item_changes', applied: null, changes: [{ item: label(a) }, { item: label(b) }, { item: label(c2) }, { item: label(dup) }, { item: label(gone) }] })
    // nothing changed before Apply
    expect((await rowOf(a)).phaseId).toBeNull()
    expect((await rowOf(gone)).status).toBe('backlog')
    const res = await apply(P.plan, chatId, messageId, 'p1')
    expect(res.status).toBe(200)
    expect(await appliedOf(P.plan, chatId, 'p1')).toEqual({ at: expect.any(String), backUntil: expect.any(String), changed: [a, b, c2, dup, gone].map((x) => ({ id: x.id, key: x.key })) })
    expect(await rowOf(a)).toMatchObject({ phaseId: found!.id, status: 'backlog' })
    expect(await rowOf(b)).toMatchObject({ phaseId: core!.id })
    expect(await rowOf(c2)).toMatchObject({ phaseId: null })
    expect(await rowOf(dup)).toMatchObject({ status: 'canceled' })
    expect(await rowOf(gone)).toMatchObject({ status: 'canceled' })
    expect(await rowOf(kept)).toMatchObject({ status: 'backlog' })
    // the merge: a note in each discussion, by the person; a plain cancel has none
    expect(await notesOf(dup)).toEqual([{ body: `Canceled as a duplicate of ${kept.key}: the work goes on there.`, source: 'person', author: P.plan.userId }])
    expect(await notesOf(kept)).toEqual([{ body: `${dup.key} was canceled as a duplicate of this item.`, source: 'person', author: P.plan.userId }])
    expect(await notesOf(gone)).toEqual([])
    // the history names the person who pressed Apply
    const events = (await w.t.admin`select item_id as item, actor_user_id as actor, source, field from work_item_events where item_id in (${a.id}, ${dup.id}) and field in ('phase', 'status') order by at, id`) as Array<Record<string, string>>
    expect(events).toEqual([
      { item: a.id, actor: P.plan.userId, source: 'person', field: 'phase' },
      { item: dup.id, actor: P.plan.userId, source: 'person', field: 'status' },
    ])
    // pressed again: 409, nothing twice
    expect((await apply(P.plan, chatId, messageId, 'p1')).status).toBe(409)
    expect(await notesOf(kept)).toHaveLength(1)
  })

  test('WI-2: two presses at once apply once; a viewer is refused and nothing changes', async () => {
    const [ph] = await phasesOf('Twice')
    const it = await planned('Once', undefined)
    const dup = await planned('Dup')
    const kept = await planned('Kept')
    const { chatId, messageId } = await proposed(P.plan, [await changesOf([{ it, phase: ph! }, { it: dup, cancel: true, duplicateOf: kept }])])
    const both = await Promise.all([apply(P.plan, chatId, messageId, 'p1'), apply(P.plan, chatId, messageId, 'p1')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await notesOf(kept)).toHaveLength(1)
    expect((await rowOf(it)).phaseId).toBe(ph!.id)

    const mine = await planned('Not for viewers')
    const viewers = await proposed(P.viewer, [await changesOf([{ it: mine, cancel: true }])])
    const refused = await apply(P.viewer, viewers.chatId, viewers.messageId, 'p1')
    expect(refused.status).toBe(403)
    expect((await rowOf(mine)).status).toBe('backlog')
    expect(await appliedOf(P.viewer, viewers.chatId, 'p1')).toBeNull()
  })

  test('WI-2: an item changed since the proposal is 409 naming it, and nothing of the plan is applied (a phase set before the cancel is undone too)', async () => {
    const [ph] = await phasesOf('Conflict')
    const first = await planned('Phased first')
    const later = await planned('Canceled later')
    const p = await changesOf([{ it: first, phase: ph! }, { it: later, cancel: true }])
    const { chatId, messageId } = await proposed(P.plan, [p])
    // someone edits the item to cancel after the proposal
    await inA((tx) => updateWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), later.id, { priority: 'high' }))
    const res = await apply(P.plan, chatId, messageId, 'p1')
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('version_conflict')
    expect(res.body.error.details.item).toBe(later.key)
    // the bulk edit of `first` ran first in the same transaction and was rolled back
    expect((await rowOf(first)).phaseId).toBeNull()
    expect((await rowOf(later)).status).toBe('backlog')
    expect(await appliedOf(P.plan, chatId, 'p1')).toBeNull()

    // a stale item of the bulk edit is named the same way
    const stale = await planned('Stale phase')
    const p2 = await changesOf([{ it: stale, phase: ph! }])
    const two = await proposed(P.plan, [p2])
    await inA((tx) => updateWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, owner(), stale.id, { priority: 'low' }))
    const res2 = await apply(P.plan, two.chatId, two.messageId, 'p1')
    expect([res2.status, res2.body.error.code, res2.body.error.details.item]).toEqual([409, 'version_conflict', stale.key])
    expect(res2.body.error.message).toBe(`${stale.key} changed since the proposal, so nothing was changed.`)
    expect((await rowOf(stale)).phaseId).toBeNull()
  })

  test('WI-2: what changed under the plan since: a phase deleted, the kept item canceled, an item deleted, an order now wrong; 409/404 and nothing applied', async () => {
    const [early, late, doomed] = await phasesOf('Early', 'Late', 'Doomed')
    // a deleted phase
    const x = await planned('Into a doomed phase')
    const gonePhase = await proposed(P.plan2, [await changesOf([{ it: x, phase: doomed! }])])
    await w.t.admin`delete from spec_project_phases where id = ${doomed!.id}`
    const r1 = await apply(P.plan2, gonePhase.chatId, gonePhase.messageId, 'p1')
    expect([r1.status, r1.body.error.code, r1.body.error.details]).toEqual([409, 'conflict', { reason: 'phase_gone', item: x.key }])
    expect(r1.body.error.message).toBe(`The phase ${doomed!.name} was deleted since the proposal, so nothing was changed.`)
    // the kept item canceled since
    const dup = await planned('A duplicate')
    const kept = await planned('The kept one')
    const keptGone = await proposed(P.plan2, [await changesOf([{ it: dup, cancel: true, duplicateOf: kept }])])
    await w.t.admin`update work_items set status = 'canceled' where id = ${kept.id}`
    const r2 = await apply(P.plan2, keptGone.chatId, keptGone.messageId, 'p1')
    expect([r2.status, r2.body.error.code, r2.body.error.details]).toEqual([409, 'conflict', { reason: 'duplicate_canceled', item: dup.key }])
    expect((await rowOf(dup)).status).toBe('backlog')
    // an item deleted since
    const del = await planned('Deleted since')
    const delProposal = await proposed(P.plan2, [await changesOf([{ it: del, phase: early! }])])
    await w.t.admin`delete from work_items where id = ${del.id}`
    const r3 = await apply(P.plan2, delProposal.chatId, delProposal.messageId, 'p1')
    expect([r3.status, r3.body.error.code, r3.body.error.details]).toEqual([404, 'not_found', { item: del.key }])
    // a dependency added since makes the phase too early
    const waiter = await planned('Waits')
    const waited = await planned('Waited for', late!.id)
    const order = await proposed(P.plan2, [await changesOf([{ it: waiter, phase: early! }])])
    await waitsOn(waiter, waited)
    const r4 = await apply(P.plan2, order.chatId, order.messageId, 'p1')
    expect([r4.status, r4.body.error.code, r4.body.error.details.reason]).toEqual([409, 'conflict', 'phase_order'])
    expect(r4.body.error.details.problems).toEqual([{ item: waiter.key, phase: early!.name, waitsFor: waited.key, waitsForPhase: late!.name }])
    expect(r4.body.error.message).toContain(`${waiter.key} (${early!.name}) waits for ${waited.key} (${late!.name})`)
    expect((await rowOf(waiter)).phaseId).toBeNull()
    for (const t of [gonePhase, keptGone, delProposal, order]) expect(await appliedOf(P.plan2, t.chatId, 'p1')).toBeNull()
    // once the order is mended (the dependency gone), the same proposal applies
    await w.t.admin`delete from work_item_dependencies where item_id = ${waiter.id}`
    expect((await apply(P.plan2, order.chatId, order.messageId, 'p1')).status).toBe(200)
    expect((await rowOf(waiter)).phaseId).toBe(early!.id)
  })

  test('WI-2: a discussion at its comment limit skips its note; the merge itself is made', async () => {
    const dup = await planned('Full discussion')
    const kept = await planned('Kept with room')
    await w.t.admin`
      insert into work_item_comments (id, org_id, project_id, item_id, author_user_id, source, body)
      select gen_random_uuid(), ${A}, ${projectId}, ${dup.id}, ${P.owner.userId}, 'person', 'Comment ' || n from generate_series(1, 200) as n`
    const { chatId, messageId } = await proposed(P.plan2, [await changesOf([{ it: dup, cancel: true, duplicateOf: kept }])])
    expect((await apply(P.plan2, chatId, messageId, 'p1')).status).toBe(200)
    expect((await rowOf(dup)).status).toBe('canceled')
    expect(await notesOf(dup)).toHaveLength(200)
    expect(await notesOf(kept)).toEqual([{ body: `${dup.key} was canceled as a duplicate of this item.`, source: 'person', author: P.plan2.userId }])
  })
})

// ── limits ──────────────────────────────────────────────────────────────────

describe('limits', () => {
  test('a chat of 199 messages has no room for a question and its answer: 409 chat_full', async () => {
    const chatId = await newChat(P.limits)
    await w.t.admin`
      insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at, finished_at)
      select gen_random_uuid(), ${A}, ${chatId}, 'person', 'filler', 'done', now(), now() from generate_series(1, 199)`
    const res = await send(P.limits, chatId, 'One more?')
    expect([res.status, res.body.error.code, res.body.error.details?.max]).toEqual([409, 'chat_full', 200])
  })

  test("the person's daily answers: 429 with Retry-After to the next UTC midnight; deleted chats count", async () => {
    cfg.chatTurnsPerPersonPerDay = 2
    try {
      const a = await newChat(P.limits)
      const s1 = await sent(P.limits, a, 'One')
      await finishTurn(env, { orgId: A, messageId: s1.messageId, status: 'done', text: 'ok' })
      const s2 = await sent(P.limits, a, 'Two')
      await finishTurn(env, { orgId: A, messageId: s2.messageId, status: 'done', text: 'ok' })
      expect((await api.call(P.limits, 'DELETE', chatPath(a))).status).toBe(204)
      const b = await newChat(P.limits)
      const res = await send(P.limits, b, 'Three')
      expect([res.status, res.body.error.code]).toEqual([429, 'rate_limited'])
      // #1116: which limit it is, so that the page names the day and not the jobs of the last hour
      expect(res.body.error.details).toMatchObject({ reason: 'person_day', limit: 2 })
      const retry = Number(res.headers.get('retry-after'))
      const midnight = Math.ceil((w.clock.now + 1) / 86_400_000) * 86_400_000
      expect(Math.abs(retry - Math.ceil((midnight - w.clock.now) / 1000))).toBeLessThanOrEqual(1)
      // another person is not limited by it
      expect((await send(P.editor2, await newChat(P.editor2), 'Mine')).status).toBe(202)
    } finally {
      cfg.chatTurnsPerPersonPerDay = DEFAULTS.chatTurnsPerPersonPerDay
    }
  })

  test("the organisation's own numbers: how much one person may ask in a day, and what a day may cost", async () => {
    const put = async (own: { answersPerPerson?: number; specsDayUsd?: number }) => {
      await w.t.admin`
        insert into org_agent_limits (org_id, answers_per_person, specs_day_usd, version, updated_at) values (${A}, ${own.answersPerPerson ?? null}, ${own.specsDayUsd ?? null}, 1, now())
        on conflict (org_id) do update set answers_per_person = excluded.answers_per_person, specs_day_usd = excluded.specs_day_usd`
    }
    const asked = ((await w.t.admin`
      select count(*)::int as n from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id
      where m.org_id = ${A} and c.user_id = ${P.limits.userId} and m.role = 'agent' and m.created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`) as Array<{ n: number }>)[0]!.n
    try {
      await put({ answersPerPerson: asked + 1 })
      const chat = await newChat(P.limits)
      const one = await sent(P.limits, chat, 'One more')
      await finishTurn(env, { orgId: A, messageId: one.messageId, status: 'done', text: 'ok' })
      const over = await send(P.limits, chat, 'And another')
      expect([over.status, over.body.error.details]).toEqual([429, expect.objectContaining({ reason: 'person_day', limit: asked + 1 })])
      await put({ answersPerPerson: asked + 2, specsDayUsd: 0.01 })
      const dear = await send(P.limits, chat, 'And another')
      expect([dear.status, dear.body.error.details]).toEqual([402, expect.objectContaining({ limitKey: 'specs.agent.daily_cost', limit: 0.01, raisable: true })])
      expect(dear.body.error.details).not.toHaveProperty('held')
      await put({ answersPerPerson: asked + 2 })
      expect((await send(P.limits, chat, 'And another')).status).toBe(202)
    } finally {
      await w.t.admin`delete from org_agent_limits where org_id = ${A}`
    }
  })

  test('SGN-10: a guest of the project asks only when the organisation lets its guests, and for as many answers a month as it says; a member is not counted', async () => {
    const guest = await w.signIn(`agc-guest-${Date.now().toString(36)}@client.test`)
    await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
    const refusal = (a: Answer) => ({ status: a.status, code: a.body.error?.code, reason: a.body.error?.details?.reason })
    try {
      // off at first: told so before anything of how the organisation connects its AI
      expect(refusal(await send(guest, await newChat(guest), 'May I ask?'))).toEqual({ status: 409, code: 'agent_not_ready', reason: 'guests_off' })
      const readiness = await api.call(guest, 'GET', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-readiness`)
      expect([readiness.status, readiness.body]).toEqual([200, { ready: false, reason: 'guests_off', canFix: false, connection: null }])

      await w.t.admin`insert into org_guest_settings (org_id, enabled, ai_enabled, ai_answers, updated_at) values (${A}, true, true, 2, now())
        on conflict (org_id) do update set enabled = true, ai_enabled = true, ai_answers = 2`
      const chat = await newChat(guest)
      const first = await sent(guest, chat, 'One')
      await finishTurn(env, { orgId: A, messageId: first.messageId, status: 'done', text: 'ok' })
      const second = await sent(guest, chat, 'Two')
      await finishTurn(env, { orgId: A, messageId: second.messageId, status: 'done', text: 'ok', usage: { costUsd: 0.03 } })
      // QAL: what it cost is not said to a guest, neither with the chat nor on its stream; it counts for the organisation
      const read = await api.call(guest, 'GET', chatPath(chat))
      expect(read.body.messages.filter((m: AgentChatMessage) => m.role === 'agent').map((m: AgentChatMessage) => [m.status, m.costUsd])).toEqual([['done', null], ['done', null]])
      expect(((await w.t.admin`select cost_usd::float8 as usd from spec_agent_chat_messages where id = ${second.messageId}`) as Array<{ usd: number }>)[0]).toEqual({ usd: 0.03 })
      // the chat deleted: its answers were asked for all the same
      expect((await api.call(guest, 'DELETE', chatPath(chat))).status).toBe(204)
      const over = await send(guest, await newChat(guest), 'Three')
      expect(refusal(over)).toEqual({ status: 429, code: 'rate_limited', reason: 'guest_month' })
      const now = new Date(w.clock.now)
      const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
      expect(over.body.error.details).toMatchObject({ limit: 2, resetsAt: new Date(next).toISOString() })
      expect(Math.abs(Number(over.headers.get('retry-after')) - Math.ceil((next - w.clock.now) / 1000))).toBeLessThanOrEqual(1)
      // a member asks as before
      const mine = await send(P.editor2, await newChat(P.editor2), 'Mine')
      expect(mine.status).toBe(202)
      await finishTurn(env, { orgId: A, messageId: mine.body.messageId, status: 'canceled' })
    } finally {
      await w.t.admin`delete from org_guest_settings where org_id = ${A}`
      await w.t.admin`delete from org_guests where org_id = ${A} and user_id = ${guest.userId}`
    }
  })

  test("the organisation's daily agent cost: a streaming answer reserves its cap; past the limit 402 quota_exceeded", async () => {
    const spentRows = (await w.t.admin`select coalesce(sum(cost_usd), 0)::float8 as s from spec_agent_chat_messages where org_id = ${A} and role = 'agent' and finished_at >= date_trunc('day', now() at time zone 'utc')`) as Array<{ s: number }>
    const streamingRows = (await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where org_id = ${A} and status = 'streaming'`) as Array<{ n: number }>
    // room for exactly one more reservation
    cfg.orgDailyCostUsd = Math.round((spentRows[0]!.s + (streamingRows[0]!.n + 1) * cfg.chatMaxCostUsd + 0.2) * 100) / 100
    try {
      const first = await sent(P.cost, await newChat(P.cost), 'Reserve')
      const res = await send(P.cost, await newChat(P.cost), 'Over')
      expect([res.status, res.body.error.code, res.body.error.details?.limitKey]).toEqual([402, 'quota_exceeded', 'specs.agent.daily_cost'])
      // nobody has spent it: whoever asks reads that there is room again when an answer ends, not that the day is over
      expect([res.body.error.details?.held, res.body.error.message]).toEqual([true, expect.stringContaining('Try again when some of it has ended')])
      // the answer ends, its real cost counts instead of the cap: room again
      await finishTurn(env, { orgId: A, messageId: first.messageId, status: 'done', text: 'cheap', usage: { costUsd: 0.01 } })
      const after = await send(P.cost, await newChat(P.cost), 'Now')
      expect(after.status).toBe(202)
      await finishTurn(env, { orgId: A, messageId: after.body.messageId, status: 'canceled' })
      // spent, and nothing runs that could give it back
      cfg.orgDailyCostUsd = 0.01
      const over = await send(P.cost, await newChat(P.cost), 'Spent')
      expect([over.status, over.body.error.details?.held, over.body.error.message]).toEqual([402, undefined, "The organisation's agents reached today's cost limit."])
    } finally {
      cfg.orgDailyCostUsd = DEFAULTS.orgDailyCostUsd
    }
  })
})

// ── the kill switch ─────────────────────────────────────────────────────────

describe('the kill switch specs.agent_chat', () => {
  test('off at the route: starting a chat is 403 feature_disabled', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.agent_chat', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const off = w.app({ deps: { flags } })
    apps.push(off)
    const res = await off.call(P.editor, 'POST', chatsPath(), {})
    expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
    flags.stop?.()
  })

  test('off in the service: start and send are refused; reading, applying and deleting keep working', async () => {
    const { chatId, messageId } = await answered(P.editor, `Item${proposalsBlock([{ kind: 'work_items', summary: 's', items: [{ title: 'Still works' }] }])}`)
    flag.on = false
    try {
      expect((await api.call(P.editor, 'POST', chatsPath(), {})).body.error.code).toBe('feature_disabled')
      const res = await send(P.editor, chatId, 'Blocked')
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      expect((await detail(P.editor, chatId)).messages).toHaveLength(2)
      expect((await api.call(P.editor, 'POST', `${chatPath(chatId)}/messages/${messageId}/apply`, { proposalId: 'p1' })).status).toBe(200)
      expect((await api.call(P.editor, 'DELETE', chatPath(chatId))).status).toBe(204)
    } finally {
      flag.on = true
    }
  })
})

// ── retention, deletion, export ─────────────────────────────────────────────

describe("the person's data", () => {
  test('the purge removes chats deleted more than 24 hours ago and chats unused for the retention days, with their messages', async () => {
    const deleted = await newChat(P.editor2)
    const old = await newChat(P.editor2)
    const fresh = await newChat(P.editor2)
    const s = await sent(P.editor2, fresh, 'Keep me')
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'kept' })
    await api.call(P.editor2, 'DELETE', chatPath(deleted))
    await w.t.admin`update spec_agent_chats set updated_at = ${new Date(w.clock.now - 181 * 86_400_000)} where id = ${old}`
    const at = w.clock.now + 25 * 3_600_000
    const removed = await purgeAgentChats(w.t.db, at, 180)
    expect(removed).toBeGreaterThanOrEqual(2)
    const left = (await w.t.admin`select id from spec_agent_chats where id in (${deleted}, ${old}, ${fresh})`) as Array<{ id: string }>
    expect(left.map((r) => r.id)).toEqual([fresh])
    const messages = (await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${fresh}`) as Array<{ n: number }>
    expect(messages[0]!.n).toBe(2)
  })

  test("the personal export holds the person's chats that are not deleted, each with its messages, and nobody else's", async () => {
    const person = await w.signIn(`agc-export-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, person, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'editor'), { userId: P.owner.userId })
    const { chatId } = await answered(person, `Answer [doc:${docId}]`, { question: 'Export me' })
    const gone = await newChat(person)
    await api.call(person, 'DELETE', chatPath(gone))
    const files: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: person.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: (name: string, n: number) => void (counts[name] = (counts[name] ?? 0) + n),
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const chats = files['agent-chats.json'] as Array<{ id: string; userId: string; messages: Array<{ role: string; text: string }> }>
    expect(chats.map((x) => x.id)).toEqual([chatId])
    expect(chats[0]!.userId).toBe(person.userId)
    expect(chats[0]!.messages.map((m) => [m.role, m.text])).toEqual([
      ['person', 'Export me'],
      ['agent', `Answer [doc:${docId}]`],
    ])
    // AGT-4.2: and the files of the chats (none here; attachments.integration.ts exports some)
    expect(counts).toEqual({ agentChats: 1, agentChatMessages: 2, agentChatFiles: 0 })
    expect(files['agent-chat-files.json']).toEqual([])
  })

  test("the deletion step removes every chat of the person and their messages", async () => {
    const person = await w.signIn(`agc-delete-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, person, 'viewer')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'viewer'), { userId: P.owner.userId })
    const { chatId } = await answered(person, 'bye')
    const keep = await newChat(P.editor2)
    expect(await deleteAgentChatsOf(w.t.db, person.userId)).toBe(1)
    expect(((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId}`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(((await w.t.admin`select count(*)::int as n from spec_agent_chats where id = ${keep}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })
})

// ── GRN-2: the Questions card ───────────────────────────────────────────────

describe('GRN-2: the Questions card', () => {
  const CARD: AgentChatQuestion[] = [
    { id: 'q1', kind: 'choice', text: 'Which database should sign-in use?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: true },
    { id: 'q2', kind: 'choice', text: 'Lock after how many tries?', options: [{ id: 'a', label: '3' }, { id: 'b', label: '5' }], recommended: null, other: false },
    { id: 'q3', kind: 'text', text: 'Who signs off the design?' },
  ]

  /** A chat of `who` whose last answer asked CARD (as `ask_questions` stores it) and ended `status`. */
  async function asked(who: Person, status: 'done' | 'failed' | 'canceled' = 'done', card: AgentChatQuestion[] = CARD) {
    const chatId = await newChat(who)
    const s = await sent(who, chatId, 'Design the sign-in service')
    await w.t.admin`update spec_agent_chat_messages set questions = ${JSON.stringify(card)}::text::jsonb where id = ${s.messageId}`
    const done = await finishTurn(env, { orgId: A, messageId: s.messageId, status, ...(status === 'failed' ? { errorCode: 'cost_limit' as const } : {}), text: 'Two designs fit.', usage: { model: 'deepseek-chat', costUsd: 0.01, toolCalls: 2 } })
    if (!done) throw new Error('the turn did not finish')
    return { chatId, cardId: s.messageId, message: done.message }
  }

  const answer = (who: Person, chatId: string, answers: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    api.call(who, 'POST', `${chatPath(chatId)}/messages`, { answers, ...extra })

  test('an answer that asked carries its card; the chat needs input in its detail and in the list; the audit counts the questions', async () => {
    const { chatId, cardId, message } = await asked(P.cards)
    expect(message.questions).toEqual(CARD)
    const got = await detail(P.cards, chatId)
    expect(got.chat.needsInput).toBe(true)
    expect(got.messages.at(-1)).toMatchObject({ id: cardId, role: 'agent', status: 'done', text: 'Two designs fit.', questions: CARD })
    expect(got.messages[0]!.questions).toBeUndefined()
    const listed = await api.call(P.cards, 'GET', chatsPath())
    expect(listed.body.items.find((x: { id: string }) => x.id === chatId)).toMatchObject({ needsInput: true })
    expect((await auditRows('specs.agent_chat.turn_finished', chatId)).at(-1)!.details).toMatchObject({ status: 'done', question_count: 3 })
  })

  test('an answer that did not end done keeps no card, and the chat does not need input', async () => {
    for (const status of ['failed', 'canceled'] as const) {
      const { chatId, cardId, message } = await asked(P.cards, status)
      expect(message.questions).toBeNull()
      expect((await detail(P.cards, chatId)).chat.needsInput).toBe(false)
      const res = await answer(P.cards, chatId, { messageId: cardId, skipped: true })
      expect([status, res.status, res.body.error?.code]).toEqual([status, 409, 'questions_closed'])
      expect((await auditRows('specs.agent_chat.turn_finished', chatId)).at(-1)!.details).toMatchObject({ question_count: 0 })
    }
  })

  test('answers are written as the person\'s message the agent reads, kept as given, and the card closes', async () => {
    const { chatId, cardId } = await asked(P.cards)
    const before = started.length
    const note = kept(`Keep it cheap ${Bun.randomUUIDv7()}`)
    const res = await answer(P.cards, chatId, { messageId: cardId, answers: [{ questionId: 'q3', text: '  Priya and Sam 🙂  ' }, { questionId: 'q1', optionId: 'a' }], note })
    expect(res.status).toBe(202)
    const s = SentAgentChatMessage.parse(res.body)
    expect(s.question.text).toBe(
      ['My answers to your questions:', '', '1. Which database should sign-in use?', '   Answer: PostgreSQL (your recommendation)', '2. Lock after how many tries?', '   Not answered.', '3. Who signs off the design?', '   Answer: Priya and Sam 🙂', '', 'My note:', note].join('\n'),
    )
    expect(s.question.answers).toEqual({ messageId: cardId, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q3', text: 'Priya and Sam 🙂' }], note })
    expect(s.answer).toMatchObject({ role: 'agent', status: 'streaming' })
    expect(started.length).toBe(before + 1)
    expect(started.at(-1)).toMatchObject({ chatId, questionId: s.question.id, messageId: s.messageId })
    const got = await detail(P.cards, chatId)
    expect(got.chat.needsInput).toBe(false)
    // the card stays on its answer (the web app shows it read-only, with the answers)
    expect(got.messages.find((m) => m.id === cardId)!.questions).toEqual(CARD)
    expect(got.messages.find((m) => m.id === s.question.id)!.answers?.answers).toHaveLength(2)
    // once: a second press, even after the next answer ended, is refused and stores nothing
    const again = await answer(P.cards, chatId, { messageId: cardId, answers: [{ questionId: 'q2', optionId: 'b' }] })
    expect([again.status, again.body.error.code]).toEqual([409, 'turn_in_progress'])
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'Using PostgreSQL.' })
    const late = await answer(P.cards, chatId, { messageId: cardId, answers: [{ questionId: 'q2', optionId: 'b' }] })
    expect([late.status, late.body.error.code]).toEqual([409, 'questions_closed'])
    expect((await detail(P.cards, chatId)).messages).toHaveLength(4)
  })

  test('two presses at once: one is taken, the other refused, and one turn starts', async () => {
    const { chatId, cardId } = await asked(P.cards)
    const before = started.length
    const [x, y] = await Promise.all([
      answer(P.cards, chatId, { messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }] }),
      answer(P.cards, chatId, { messageId: cardId, skipped: true }),
    ])
    expect([x.status, y.status].sort()).toEqual([202, 409])
    expect(['turn_in_progress', 'questions_closed']).toContain((x.status === 409 ? x : y).body.error.code)
    expect(started.length).toBe(before + 1)
    expect((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId} and answers is not null`) as Array<{ n: number }>).toEqual([{ n: 1 }])
  })

  test('a skip asks the agent to go on with its assumptions; a note may come with it', async () => {
    const { chatId, cardId } = await asked(P.viewer)
    const res = await answer(P.viewer, chatId, { messageId: cardId, skipped: true, note: '  Use the defaults. ' })
    expect(res.status).toBe(202)
    expect(res.body.question.text).toBe('I skipped your questions. Go on without my answers: make the assumptions you need, and say which ones you made. Where you asked whether to go ahead with a change, this is not a yes: leave it undone, and say so.\n\nMy note:\nUse the defaults.')
    expect(res.body.question.answers).toEqual({ messageId: cardId, skipped: true, answers: [], note: 'Use the defaults.' })
  })

  test("only the chat's owner answers: another member, the organisation's owner and another organisation get 404", async () => {
    const { chatId, cardId } = await asked(P.cards)
    for (const who of [P.editor2, P.owner, P.outsider]) {
      const res = await answer(who, chatId, { messageId: cardId, skipped: true })
      expect({ who: who.email, status: res.status, code: res.body.error.code }).toEqual({ who: who.email, status: 404, code: 'not_found' })
    }
    expect((await detail(P.cards, chatId)).chat.needsInput).toBe(true)
  })

  test('a later message closes the card: the chat no longer needs input and the card takes no answers', async () => {
    const { chatId, cardId } = await asked(P.cards)
    const s = await sent(P.cards, chatId, 'Never mind, just use PostgreSQL.')
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'Fine.' })
    expect((await detail(P.cards, chatId)).chat.needsInput).toBe(false)
    const res = await answer(P.cards, chatId, { messageId: cardId, skipped: true })
    expect([res.status, res.body.error.code]).toEqual([409, 'questions_closed'])
  })

  test('answers that name another message, or a message of another chat, are refused as closed', async () => {
    const { chatId } = await asked(P.cards)
    const other = await asked(P.cards)
    for (const messageId of [other.cardId, Bun.randomUUIDv7()]) {
      const res = await answer(P.cards, chatId, { messageId, skipped: true })
      expect([res.status, res.body.error.code]).toEqual([409, 'questions_closed'])
    }
    // the chat's own question is no card either
    const mine = await detail(P.cards, chatId)
    const res = await answer(P.cards, chatId, { messageId: mine.messages[0]!.id, skipped: true })
    expect([res.status, res.body.error.code]).toEqual([409, 'questions_closed'])
  })

  test('what the card does not take: 400 validation_failed naming where, and nothing stored', async () => {
    const { chatId, cardId } = await asked(P.cards)
    const refused: Array<[Record<string, unknown>, number, string]> = [
      [{ messageId: cardId }, 400, 'body.answers.answers'],
      [{ messageId: cardId, answers: [{ questionId: 'q4', optionId: 'a' }] }, 400, 'body.answers.answers.0.questionId'],
      [{ messageId: cardId, answers: [{ questionId: 'q1', optionId: 'a' }, { questionId: 'q1', optionId: 'b' }] }, 400, 'body.answers.answers.1.questionId'],
      [{ messageId: cardId, answers: [{ questionId: 'q2', optionId: 'c' }] }, 400, 'body.answers.answers.0.optionId'],
      [{ messageId: cardId, answers: [{ questionId: 'q2', text: '4' }] }, 400, 'body.answers.answers.0.optionId'],
      [{ messageId: cardId, answers: [{ questionId: 'q3', optionId: 'a' }] }, 400, 'body.answers.answers.0.optionId'],
      [{ messageId: cardId, answers: [{ questionId: 'q3', text: '   ' }] }, 400, 'body.answers.answers.0.text'],
      [{ messageId: cardId, skipped: true, answers: [{ questionId: 'q1', optionId: 'a' }] }, 400, 'body.answers.answers'],
      [{ messageId: cardId, answers: [{ questionId: 'q3', text: 'x'.repeat(AGENT_CHAT_LIMITS.answerChars + 1) }] }, 400, ''],
      [{ messageId: cardId, note: 'n'.repeat(AGENT_CHAT_LIMITS.noteChars + 1) }, 400, ''],
      [{ messageId: 'not-an-id', skipped: true }, 400, ''],
    ]
    for (const [body, status, path] of refused) {
      const res = await answer(P.cards, chatId, body)
      expect({ body, status: res.status, code: res.body.error?.code }).toEqual({ body, status, code: 'validation_failed' })
      if (path) expect(res.body.error.details).toEqual([expect.objectContaining({ path })])
    }
    // text and answers together, or neither
    expect((await api.call(P.cards, 'POST', `${chatPath(chatId)}/messages`, { text: 'Both', answers: { messageId: cardId, skipped: true } })).status).toBe(400)
    expect((await api.call(P.cards, 'POST', `${chatPath(chatId)}/messages`, {})).status).toBe(400)
    // AGT-4's references go with a question, not with answers
    const withRefs = await api.call(P.cards, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: cardId, skipped: true }, references: [{ kind: 'document', id: docId }] })
    expect([withRefs.status, withRefs.body.error?.code]).toEqual([400, 'validation_failed'])
    const got = await detail(P.cards, chatId)
    expect([got.messages.length, got.chat.needsInput]).toEqual([2, true])
  })

  test('the longest answers fit one message: eight answers of 2,000 characters and a note of 2,000', async () => {
    const eight: AgentChatQuestion[] = Array.from({ length: 8 }, (_, i) => ({ id: `q${i + 1}`, kind: 'text' as const, text: `${'Why '.repeat(124)}${i}?` }))
    const { chatId, cardId } = await asked(P.cards, 'done', eight)
    const res = await answer(P.cards, chatId, { messageId: cardId, answers: eight.map((q) => ({ questionId: q.id, text: 'ж'.repeat(AGENT_CHAT_LIMITS.answerChars) })), note: '😀'.repeat(AGENT_CHAT_LIMITS.noteChars) })
    expect(res.status).toBe(202)
    expect([...res.body.question.text].length).toBeLessThanOrEqual(AGENT_CHAT_LIMITS.textChars)
    expect(res.body.question.text.endsWith('😀'.repeat(10))).toBe(true)
  })

  test("the personal export holds a card and the answers given to it", async () => {
    const person = await w.signIn(`agc-grn2-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, person, 'editor')
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, person.userId, 'editor'), { userId: P.owner.userId })
    const { chatId, cardId } = await asked(person)
    expect((await answer(person, chatId, { messageId: cardId, answers: [{ questionId: 'q2', optionId: 'b' }] })).status).toBe(202)
    const files: Record<string, unknown> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: person.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const [chat] = files['agent-chats.json'] as Array<{ messages: Array<{ role: string; questions: unknown; answers: unknown }> }>
    expect(chat!.messages.map((m) => [m.role, m.questions !== null, m.answers !== null])).toEqual([
      ['person', false, false],
      ['agent', true, false],
      ['person', false, true],
      ['agent', false, false],
    ])
    expect(chat!.messages[2]!.answers).toEqual({ messageId: cardId, skipped: false, answers: [{ questionId: 'q2', optionId: 'b' }] })
  })

  test('the database keeps a card on answers only, and answers on questions only', async () => {
    const { chatId, cardId } = await asked(P.cards)
    const question = (await detail(P.cards, chatId)).messages[0]!.id
    await expect(w.t.admin`update spec_agent_chat_messages set questions = '[]'::jsonb where id = ${question}`).rejects.toThrow(/spec_agent_chat_messages_questions_role_check/)
    await expect(w.t.admin`update spec_agent_chat_messages set answers = '{}'::jsonb where id = ${cardId}`).rejects.toThrow(/spec_agent_chat_messages_answers_role_check/)
    await expect(w.t.admin`update spec_agent_chat_messages set questions = '{}'::jsonb where id = ${cardId}`).rejects.toThrow(/check/)
  })
})

// ── GRN-7: Plan first ───────────────────────────────────────────────────────

describe('GRN-7: Plan first', () => {
  const planRows = async (chatId: string) =>
    ((await w.t.admin`select role, plan_only as "planOnly" from spec_agent_chat_messages where chat_id = ${chatId} order by seq`) as Array<{ role: string; planOnly: boolean }>).map((r) => [r.role, r.planOnly])

  test('a question with planOnly is stored as one with its answer; the API marks both, and a question without it marks neither', async () => {
    const chatId = await newChat(P.planFirst)
    const before = started.length
    const res = await send(P.planFirst, chatId, 'Add a recovery code to sign-in.', undefined, api, { planOnly: true })
    expect(res.status).toBe(202)
    const s = SentAgentChatMessage.parse(res.body)
    expect([s.question.planOnly, s.answer.planOnly]).toEqual([true, true])
    expect(started.length).toBe(before + 1)
    expect(await planRows(chatId)).toEqual([
      ['person', true],
      ['agent', true],
    ])
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'Two options.' })
    const plain = await send(P.planFirst, chatId, 'Thanks.', undefined, api, { planOnly: false })
    expect(plain.status).toBe(202)
    const p = SentAgentChatMessage.parse(plain.body)
    expect([p.question.planOnly, p.answer.planOnly]).toEqual([undefined, undefined])
    await finishTurn(env, { orgId: A, messageId: p.messageId, status: 'done', text: 'Fine.' })
    const got = await detail(P.planFirst, chatId)
    expect(got.messages.map((m) => [m.role, m.planOnly ?? false])).toEqual([
      ['person', true],
      ['agent', true],
      ['person', false],
      ['agent', false],
    ])
    // the raw JSON carries the key only when true
    const raw = await api.call(P.planFirst, 'GET', chatPath(chatId))
    expect(raw.body.messages.map((m: Record<string, unknown>) => Object.hasOwn(m, 'planOnly'))).toEqual([true, true, false, false])
  })

  test("the answer that makes a plan has a workflow's time and cost, as the one that carries it out has; a skipped card's, a plain question's and a viewer's plan have a turn's own", async () => {
    const capsOf = (messageId: string) => (({ maxCostUsd, timeoutMs }) => [maxCostUsd, timeoutMs])(started.find((t) => t.messageId === messageId)!)
    const card = JSON.stringify([{ id: 'q1', kind: 'choice', text: 'Which option should I carry out?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], recommended: 'a' }])
    const planned = async (chatId: string) => {
      const plan = SentAgentChatMessage.parse((await send(P.planFirst, chatId, 'Plan the recovery codes.', undefined, api, { planOnly: true })).body)
      await w.t.admin`update spec_agent_chat_messages set questions = ${card}::text::jsonb where id = ${plan.messageId}`
      await finishTurn(env, { orgId: A, messageId: plan.messageId, status: 'done', text: 'Two options.' })
      return plan.messageId
    }
    const chatId = await newChat(P.planFirst)
    const plan = await planned(chatId)
    expect(capsOf(plan)).toEqual([5, 900_000])
    const pick = await api.call(P.planFirst, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: plan, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    expect(capsOf(pick.body.messageId)).toEqual([5, 900_000])
    await finishTurn(env, { orgId: A, messageId: pick.body.messageId, status: 'done', text: 'Done.' })
    const plain = await sent(P.planFirst, chatId, 'Thanks.')
    expect(capsOf(plain.messageId)).toEqual([0.5, undefined])
    await finishTurn(env, { orgId: A, messageId: plain.messageId, status: 'done', text: 'Fine.' })
    const skipped = await api.call(P.planFirst, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: await planned(chatId), answers: [], skipped: true } })
    expect(skipped.status).toBe(202)
    expect(capsOf(skipped.body.messageId)).toEqual([0.5, undefined])
    await finishTurn(env, { orgId: A, messageId: skipped.body.messageId, status: 'done', text: 'Nothing changed.' })
    const viewers = await send(P.viewer, await newChat(P.viewer), 'Plan the audit log.', undefined, api, { planOnly: true })
    expect(capsOf(viewers.body.messageId)).toEqual([0.5, undefined])
    await finishTurn(env, { orgId: A, messageId: viewers.body.messageId, status: 'done', text: 'Options.' })
  })

  test('planOnly with answers, with a steer, or not a boolean is 400 naming body.planOnly or the delivery; nothing is stored', async () => {
    const chatId = await newChat(P.planFirst)
    const s = await sent(P.planFirst, chatId, 'Plan the lockout rules.')
    await w.t.admin`update spec_agent_chat_messages set questions = ${JSON.stringify([{ id: 'q1', kind: 'choice', text: 'Which option should I carry out?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], recommended: 'a', other: true }])}::text::jsonb where id = ${s.messageId}`
    await finishTurn(env, { orgId: A, messageId: s.messageId, status: 'done', text: 'Two options.' })
    const count = async () => ((await w.t.admin`select count(*)::int as n from spec_agent_chat_messages where chat_id = ${chatId}`) as Array<{ n: number }>)[0]!.n
    const n = await count()
    const withAnswers = await api.call(P.planFirst, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: s.messageId, answers: [{ questionId: 'q1', optionId: 'a' }] }, planOnly: true })
    expect([withAnswers.status, withAnswers.body.error.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(withAnswers.body.error.details)).toContain('planOnly')
    for (const planOnly of ['yes', 1, null]) {
      const res = await send(P.planFirst, chatId, 'Plan it.', undefined, api, { planOnly })
      expect({ planOnly, status: res.status, code: res.body.error?.code }).toEqual({ planOnly, status: 400, code: 'validation_failed' })
    }
    expect(await count()).toBe(n)
    // the card still takes its answers without planOnly (the pick runs with writes)
    const picked = await api.call(P.planFirst, 'POST', `${chatPath(chatId)}/messages`, { answers: { messageId: s.messageId, answers: [{ questionId: 'q1', optionId: 'a' }] } })
    expect(picked.status).toBe(202)
    // while that answer streams, a steer cannot be Plan first; a queued Plan first question can wait
    const steer = await send(P.planFirst, chatId, 'And keep it short.', undefined, api, { planOnly: true, delivery: 'steer' })
    expect([steer.status, steer.body.error.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(steer.body.error.details)).toContain('planOnly')
    await finishTurn(env, { orgId: A, messageId: picked.body.messageId, status: 'done', text: 'Done.' })
  })

  test('with specs.agent_plan_first off, a Plan first question is 403 feature_disabled naming the flag and stores nothing; one without it goes', async () => {
    const chatId = await newChat(P.planFirst)
    configureAgentChat({ ...env, flagEnabled: (key, ctx) => (key === 'specs.agent_plan_first' ? false : env.flagEnabled(key, ctx)) })
    try {
      const res = await send(P.planFirst, chatId, 'Plan the recovery codes.', undefined, api, { planOnly: true })
      expect([res.status, res.body.error.code, res.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'specs.agent_plan_first' }])
      expect(await planRows(chatId)).toEqual([])
      const plain = await send(P.planFirst, chatId, 'Plan the recovery codes.', undefined, api, { planOnly: false })
      expect(plain.status).toBe(202)
      await finishTurn(env, { orgId: A, messageId: plain.body.messageId, status: 'done', text: 'Fine.' })
    } finally {
      configureAgentChat(env)
    }
  })

  test("a viewer may plan too (asking is specs.project.view); the person's export says which messages were Plan first", async () => {
    const chatId = await newChat(P.viewer)
    const s = await send(P.viewer, chatId, 'Plan the audit log.', undefined, api, { planOnly: true })
    expect(s.status).toBe(202)
    await finishTurn(env, { orgId: A, messageId: s.body.messageId, status: 'done', text: 'Options.' })
    const files: Record<string, unknown> = {}
    const ctx = {
      exportId: Bun.randomUUIDv7(),
      kind: 'personal',
      orgId: null,
      userId: P.viewer.userId,
      db: w.t.db,
      archive: { addRedactedJson: (name: string, value: unknown) => void (files[name] = value), addJson: () => undefined, addText: () => undefined, addStream: () => undefined },
      count: () => undefined,
      note: () => undefined,
      log: w.deps.logger,
      signal: new AbortController().signal,
      now: new Date(w.clock.now),
      deps: {},
    } as unknown as ExportPartContext
    await agentChatsPersonalPart(ctx)
    const chat = (files['agent-chats.json'] as Array<{ id: string; messages: Array<{ role: string; planOnly: boolean }> }>).find((c) => c.id === chatId)
    expect(chat!.messages.map((m) => [m.role, m.planOnly])).toEqual([
      ['person', true],
      ['agent', true],
    ])
  })
})

// ── the internal agent token ────────────────────────────────────────────────

describe('the internal agent token (nexgile-specs-agent)', () => {
  const verifier = () => createOAuthVerifier({ db: w.t.db, now: () => w.clock.now, publicUrl: 'http://localhost:8080', metrics: api.deps.oauth.metrics, log: w.deps.logger })

  test('specs:read on /mcp for at most 15 minutes, verified as the person, revoked when the turn ends', async () => {
    const t = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now) })
    kept(t.accessToken)
    const ok = await verifier().check(t.accessToken, '/mcp')
    expect(ok.outcome).toBe('ok')
    expect(ok.principal).toMatchObject({ userId: P.editor.userId, clientId: INTERNAL_AGENT_CLIENT_ID, scopes: ['specs:read'] })
    expect((await verifier().check(t.accessToken, '/api')).outcome).toBe('wrong_resource')
    expect(await revokeInternalAgentToken(w.t.db, t.accessToken, new Date(w.clock.now))).toBe(true)
    expect((await verifier().check(t.accessToken, '/mcp')).outcome).toBe('revoked')
    expect(await revokeInternalAgentToken(w.t.db, t.accessToken, new Date(w.clock.now))).toBe(false)
  })

  test('it expires; a second turn reuses the grant; the grant is not in Connected apps', async () => {
    const a = await issueInternalAgentToken(w.t.db, { userId: P.editor2.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 60, now: new Date(w.clock.now) })
    const b = await issueInternalAgentToken(w.t.db, { userId: P.editor2.userId, orgId: A, projectId, scopes: ['specs:read'], ttlSeconds: 60, now: new Date(w.clock.now) })
    kept(a.accessToken)
    kept(b.accessToken)
    expect(b.grantId).toBe(a.grantId)
    const v = createOAuthVerifier({ db: w.t.db, now: () => w.clock.now + 61_000, publicUrl: 'http://localhost:8080', metrics: api.deps.oauth.metrics, log: w.deps.logger })
    expect((await v.check(a.accessToken, '/mcp')).outcome).toBe('expired')
    const listed = await listGrants(w.t.db, P.editor2.userId, new Date(w.clock.now))
    expect(JSON.stringify(listed)).not.toContain(INTERNAL_AGENT_CLIENT_ID)
  })

  test('any other scope, or a life over 15 minutes, is refused', async () => {
    const base = { userId: P.editor.userId, orgId: A, projectId, now: new Date(w.clock.now) }
    await expect(issueInternalAgentToken(w.t.db, { ...base, scopes: ['specs:write'], ttlSeconds: 60 })).rejects.toThrow(RangeError)
    await expect(issueInternalAgentToken(w.t.db, { ...base, scopes: ['specs:read', 'specs:write'], ttlSeconds: 60 })).rejects.toThrow(RangeError)
    await expect(issueInternalAgentToken(w.t.db, { ...base, scopes: ['specs:read'], ttlSeconds: 901 })).rejects.toThrow(RangeError)
    await expect(issueInternalAgentToken(w.t.db, { ...base, scopes: ['specs:read'], ttlSeconds: 0 })).rejects.toThrow(RangeError)
  })
})

// ── metrics ─────────────────────────────────────────────────────────────────

describe('/metrics', () => {
  test('the turns counted by outcome, the proposals by kind; no label value is an id', () => {
    const text = envApp.deps.metrics.registry.render()
    const lines = text.split('\n').filter((l) => /^specs_agent_chat_|^specs_agent_limit_refusals_total/.test(l))
    expect(lines.some((l) => l.startsWith('specs_agent_chat_turns_total{outcome="done"}'))).toBe(true)
    expect(lines.some((l) => l.startsWith('specs_agent_chat_turns_total{outcome="canceled"}'))).toBe(true)
    expect(lines.some((l) => l.startsWith('specs_agent_chat_turns_total{outcome="failed"}'))).toBe(true)
    expect(lines.some((l) => l.startsWith('specs_agent_chat_proposals_applied_total{kind="work_items"}'))).toBe(true)
    expect(lines.some((l) => l.startsWith('specs_agent_limit_refusals_total{limit="chat_turns_daily"}'))).toBe(true)
    expect(lines.filter((l) => /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(l))).toEqual([])
  })
})
