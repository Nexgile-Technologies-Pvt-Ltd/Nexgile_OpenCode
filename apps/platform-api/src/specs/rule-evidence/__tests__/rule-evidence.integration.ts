/**
 * RUL-1.1 on PostgreSQL, SPC-02's co-editing service and the fake GitHub: the ids of a feature's rules, and lines of
 * code as what a rule rests on, through the routes and the agent's tools.
 *
 * - the route: who may name lines of code and who sees them (every role, a person the document was shared with, another
 *   organisation, signed out), what is refused and with what, GitHub down, the kill switch;
 * - `propose_document`: evidence compared with its files and kept off the chat's answer, ids that were given before
 *   renumbered with their evidence, ids written twice, the same feature proposed again, **Create**, and accepting;
 * - `suggest_spec_change`: evidence of the rule it changes, an id that was given, an id left out, the switch off;
 * - **Number the rules**: one suggestion, ids once in a project although many number at once, a rejected suggestion
 *   that gives no number back, a rule whose id waits, roles, another kind of document;
 * - a document without ids, which is as it was before.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { NumberedRules, RequirementSource, RequirementSourceList } from '@nexgile/platform-client'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { loadSkillFixture, repositoryFileText } from '../../../../test/skill-harness/fixtures.ts'
import { evidenceFor, featureMarkdown, SHOP_FEATURES } from '../../../../test/skill-harness/reverse-engineering.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { EVIDENCE_CHECK_JOB } from '../jobs.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
const SECRET_LINE = 'const approvalLimitInEuros = 500'
const REFUND = ['export function refund(amount: number): string {', `  ${SECRET_LINE}`, '  if (amount > approvalLimitInEuros) {', "    return 'approval'", '  }', "  return 'paid'", '}', ''].join('\n')

const SHOP = loadSkillFixture('brownfield-shop')
const SHOP_FILES = Object.fromEntries(SHOP.repositoryFiles.filter((f) => f.startsWith('src/')).map((f) => [f, repositoryFileText(SHOP, SHOP.repository!, f)!]))

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let collab: CollabService
let sctx: SpecsContext
let A = ''
let head = ''
const git = { alpha: '' }
const P = {} as Record<'owner' | 'admin' | 'editor' | 'commenter' | 'viewer' | 'stranger' | 'guest' | 'outsider', Person>
const org = (orgId = A) => `/api/v1/orgs/${orgId}`
let n = 0

async function pushFiles(files: Record<string, string>): Promise<string> {
  const jwt = signAppJwt(gh.privateKeyPem, { iss: gh.appId }, Math.floor(Date.now() / 1000))
  const t = await fetch(`${gh.apiUrl}/app/installations/42/access_tokens`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })
  const token = ((await t.json()) as { token: string }).token
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${gh.apiUrl}/repos/${ALPHA}${path}`, { method, headers: { authorization: `token ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    expect(res.status).toBeLessThan(300)
    return (await res.json()) as { sha: string; commit: { sha: string; commit: { tree: { sha: string } } } }
  }
  const now = await api('GET', '/branches/main')
  const tree = await api('POST', '/git/trees', { base_tree: now.commit.commit.tree.sha, tree: Object.entries(files).map(([path, content]) => ({ path, mode: '100644', type: 'blob', content })) })
  const commit = await api('POST', '/git/commits', { message: 'a push', tree: tree.sha, parents: [now.commit.sha] })
  await api('PATCH', '/git/refs/heads/main', { sha: commit.sha })
  return commit.sha
}

beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === ALPHA ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  w = await orgsWorld({ config: { github: githubConfigOf(gh) } })
  c = await twoOrgs(w, 'rev')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'stranger', 'guest'] as const) {
    P[who] = await w.signIn(`rev-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_evidence', { enabled: false }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  collab = await startCollab({
    db: w.t.db,
    config: { ...w.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: w.deps.logger,
    authenticator: w.deps.authenticator,
    audit: w.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags: w.deps.flags,
  })
  await ensureInternalAgentClient(w.t.db)
  const now = new Date()
  const installation = Bun.randomUUIDv7()
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId}, ${now}, ${now})`
  git.alpha = Bun.randomUUIDv7()
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${git.alpha}, ${A}, ${installation}, 'github', '50001', ${ALPHA}, 'main', true, ${`${gh.webUrl}/${ALPHA}`}, ${`${gh.webUrl}/${ALPHA}.git`}, ${now})`
  head = await pushFiles({ 'src/billing/refund.ts': REFUND, 'src/billing/fee.ts': 'export const lateFeePercent = 5\n', ...SHOP_FILES })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  const lines = w?.lines.join('\n') ?? ''
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.source.%'`)
  await w?.close()
  await gh?.stop()
  // no code and no path of a repository in a log line or an audit entry
  for (const text of ['approvalLimitInEuros', 'src/billing', 'lateFeePercent', 'src/checkout', 'MAX_PER_LINE']) for (const place of [lines, audits]) expect(place).not.toContain(text)
}, 60_000)

beforeEach(() => {
  gh.clearFaults()
  // a fresh minute of rate limits for each test
  w.clock.now += 61_000
})

// ── helpers ─────────────────────────────────────────────────────────────────

async function aProject(repos: readonly string[] = [git.alpha]): Promise<string> {
  const owner = { userId: P.owner.userId, source: 'person' as const }
  return w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, owner, { name: 'Evidence', key: `EV${++n}`, description: 'RUL-1', visibility: 'private' })
      for (const who of ['admin', 'editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, owner, project.id, P[who].userId, who)
      for (const gitRepositoryId of repos) await connectRepository(tx, sctx, owner, project.id, { gitRepositoryId })
      return project.id
    },
    { userId: P.owner.userId },
  )
}

const FEATURE = (...rules: string[]) => `# Billing\n\n## Overview\n\nInvoices and refunds.\n\n## Requirements\n\n${rules.map((r) => `- ${r}`).join('\n')}\n`

async function write(documentId: string, markdown: string): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: P.editor.userId }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'api'))
}
/** `by`: a person makes at most 30 documents an hour. */
async function aFeature(projectId: string, markdown: string, title = 'Billing', by = P.editor): Promise<string> {
  const res = await w.call(by, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `feature-${++n}`, title })
  expect(res.status).toBe(201)
  await write(res.body.id, markdown)
  return res.body.id
}
const markdownOf = async (documentId: string) => ((await w.t.admin`select markdown from spec_documents where id = ${documentId}`) as Array<{ markdown: string }>)[0]!.markdown
const accept = (id: string, by = P.editor) => w.call(by, 'POST', `${org()}/suggestions/${id}/accept`, {})
const reject = (id: string, by = P.editor) => w.call(by, 'POST', `${org()}/suggestions/${id}/reject`, {})
const sources = (documentId: string) => `${org()}/documents/${documentId}/sources`
async function list(who: Person, documentId: string, query = ''): Promise<RequirementSource[]> {
  const res = await w.call(who, 'GET', `${sources(documentId)}${query}`)
  expect(res.status).toBe(200)
  return RequirementSourceList.parse(res.body).items
}
const LIMIT = { path: 'src/billing/refund.ts', lineFrom: 2, lineTo: 3, quote: `${SECRET_LINE}\nif (amount > approvalLimitInEuros) {` }
const codeBody = (over: Record<string, unknown> = {}, anchor = 'REQ-BIL-001') => ({ anchor, target: { kind: 'code', ...LIMIT, routine: 'refund', part: 'the limit', ...over } })

interface ToolAnswer {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** A streaming answer of the editor's chat in a project (of `chatId`, when given), with the project's skills read. */
async function aTurn(projectId: string, chatId?: string): Promise<Turn> {
  const chat = chatId ?? Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  if (!chatId) await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chat}, ${A}, ${projectId}, ${P.editor.userId})`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd, skill_reads) values (${messageId}, ${A}, ${chat}, 'agent', 'streaming', 0.5,
      (select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null))`
  const issued = await issueInternalAgentToken(w.t.db, { userId: P.editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId: chat, messageId } })
  return { chatId: chat, messageId, token: issued.accessToken }
}
async function tool(turn: Turn, name: string, args: Record<string, unknown>, via: Pick<WorldApp, 'fetch'> = w): Promise<ToolAnswer> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
  try {
    return (await client.callTool({ name, arguments: args })) as ToolAnswer
  } finally {
    await client.close()
  }
}
const said = (a: ToolAnswer) => a.content[0]?.text ?? ''
const refusal = (a: ToolAnswer) => {
  expect(a.isError).toBe(true)
  return { code: a.structuredContent.code as string, message: a.structuredContent.message as string, details: a.structuredContent.details }
}
const proposalsOf = async (turn: Turn) => ((await w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: Array<Record<string, any>> }>)[0]!.proposals
/** The answer ends, and the person presses Create. */
async function create(turn: Turn, proposalId: string): Promise<{ documentId: string; suggestionIds: string[]; sourcesLeft?: number }> {
  await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
  const res = await w.call(P.editor, 'POST', `${org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  const { created, suggestionIds, sourcesLeft } = res.body.proposal.applied
  return { documentId: created.id, suggestionIds, ...(sourcesLeft === undefined ? {} : { sourcesLeft }) }
}

// ── the route ───────────────────────────────────────────────────────────────

describe('lines of code named by a person', () => {
  test('an editor names them; every role of the project sees the lines with their place on GitHub, and nobody else', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: Refunds over 500 need approval.', 'REQ-BIL-002: Every other refund is paid at once.'))
    const res = await w.call(P.editor, 'POST', sources(documentId), codeBody())
    expect([res.status, res.body?.error ?? null]).toEqual([201, null])
    const made = RequirementSource.parse(res.body)
    expect(made).toMatchObject({ anchor: 'REQ-BIL-001', kind: 'code', readable: true, name: 'src/billing/refund.ts:2-3', quote: null })
    expect(made.code).toEqual({
      repository: ALPHA,
      repositoryId: expect.any(String),
      path: 'src/billing/refund.ts',
      lineFrom: 2,
      lineTo: 3,
      commit: head,
      routine: 'refund',
      part: 'the limit',
      text: `  ${SECRET_LINE}\n  if (amount > approvalLimitInEuros) {`,
      state: 'checked',
      checkedAt: expect.any(String),
      url: `${gh.webUrl}/${ALPHA}/blob/${head}/src/billing/refund.ts#L2-L3`,
      changedAt: null,
      commitGone: false,
      now: null,
    })
    for (const who of [P.owner, P.admin, P.editor, P.commenter, P.viewer]) expect((await list(who, documentId))[0]!.code?.text).toContain(SECRET_LINE)

    // shared with a person who is not in the project: that there is one, not what it says
    expect((await w.call(P.owner, 'PUT', `${org()}/documents/${documentId}/shares/${P.guest.userId}`, { role: 'viewer' })).status).toBeLessThan(300)
    const theirs = await w.call(P.guest, 'GET', sources(documentId))
    expect(theirs.status).toBe(200)
    expect(RequirementSourceList.parse(theirs.body).items[0]).toMatchObject({ kind: 'code', readable: false, code: null, name: null, url: null })
    expect(JSON.stringify(theirs.body)).not.toContain('refund.ts')

    for (const [who, orgId, status] of [[P.stranger, A, 404], [P.outsider, A, 404], [P.outsider, c.orgB.id, 404], [null, A, 401]] as const) {
      const path = `/api/v1/orgs/${orgId}/documents/${documentId}/sources`
      expect((await w.call(who, 'GET', path)).status).toBe(status)
      expect((await w.call(who, 'POST', path, codeBody())).status).toBe(status)
    }
    for (const who of [P.commenter, P.viewer]) expect((await w.call(who, 'POST', sources(documentId), codeBody({ lineFrom: 6, lineTo: 6, quote: "return 'paid'" }))).status).toBe(403)
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).body.error).toMatchObject({ code: 'source_refused', details: { problem: 'already_there' } })
    expect((await w.call(P.editor, 'DELETE', `${sources(documentId)}/${made.id}`)).status).toBe(204)
    expect(await list(P.viewer, documentId)).toEqual([])
  })

  test('wrong lines answer where the words stand; invented code, a file, a repository and an anchor that are not there, bad input', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: Refunds over 500 need approval.', 'A rule without an id.'))
    const refused = async (over: Record<string, unknown>, anchor?: string) => (await w.call(P.editor, 'POST', sources(documentId), codeBody(over, anchor))).body.error
    expect(await refused({ lineFrom: 5, lineTo: 6 })).toMatchObject({ code: 'source_refused', message: 'These lines hold other code: the words are at line 2-3.', details: { problem: 'lines_wrong', places: [{ from: 2, to: 3 }] } })
    expect((await refused({ quote: 'if (amount > approvalLimitInDollars) {' })).details.problem).toBe('quote_not_found')
    expect((await refused({ path: 'src/billing/refunds.ts' })).details.problem).toBe('file_not_found')
    expect((await refused({ repository: 'octo-org/beta' })).details.problem).toBe('repository_not_connected')
    expect((await refused({ commit: 'a'.repeat(40) })).details.problem).toBe('commit_not_found')
    expect((await refused({}, 'REQ-BIL-009')).details.problem).toBe('anchor_not_found')
    for (const bad of [{ path: '../secrets.txt' }, { path: '' }, { lineFrom: 0 }, { commit: 'main' }, { quote: '' }]) expect((await refused(bad)).code).toBe('validation_failed')
    expect(await list(P.editor, documentId)).toEqual([])
  })

  test('GitHub does not answer: the evidence is kept as not checked yet, with a job that checks it', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: Refunds over 500 need approval.'))
    gh.fault({ path: /\/repos\/octo-org\/alpha\/contents\//, status: 502, body: { message: 'Bad Gateway' } })
    const res = await w.call(P.editor, 'POST', sources(documentId), codeBody())
    expect(res.status).toBe(201)
    expect(res.body.code).toMatchObject({ state: 'unchecked', checkedAt: null, commit: head, text: LIMIT.quote })
    expect((await w.t.admin`select 1 from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`).length).toBe(1)
  })

  test('the kill switch off: 403 feature_disabled, and other sources still go', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: Refunds over 500 need approval.'))
    expect((await off.call(P.editor, 'POST', sources(documentId), codeBody())).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.rule_evidence' } })
    expect((await off.call(P.editor, 'POST', sources(documentId), { anchor: 'REQ-BIL-001', target: { kind: 'statement', statement: 'The head of finance said so.' } })).status).toBe(201)
  })
})

// ── the agent's tools ───────────────────────────────────────────────────────

const evidence = (rule: string, over: Record<string, unknown> = {}) => ({ rule, ...LIMIT, ...over })
const PAID = { lineFrom: 6, quote: "return 'paid'" }

describe('propose_document', () => {
  const proposal = (over: Record<string, unknown> = {}) => ({
    type: 'feature',
    title: 'Billing',
    summary: 'From the code',
    markdown: '## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n- REQ-BIL-002: Every other refund is paid at once.\n\n## Behaviour and rules\n\n- REQ-BIL-003: See REQ-BIL-001 for the limit.\n- A late fee is 5 % a month.\n',
    evidence: [evidence('REQ-BIL-001'), evidence('REQ-BIL-002', { ...PAID, lineTo: undefined, part: 'the rest' })],
    ...over,
  })

  test('wrong evidence is refused by name and nothing is proposed; the corrected call keeps the lines off the answer; Create and accepting make them count', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    const wrong = refusal(await tool(turn, 'propose_document', proposal({ evidence: [evidence('REQ-BIL-001', { lineFrom: 4, lineTo: 5 }), evidence('REQ-BIL-002', PAID), evidence('REQ-BIL-002', { quote: 'return "invented"' })] })))
    expect(wrong.code).toBe('source_refused')
    expect(wrong.message).toContain('Nothing was written: 2 pieces of evidence were refused.')
    expect(wrong.message).toContain('evidence[0] (REQ-BIL-001, src/billing/refund.ts:4-5): These lines hold other code: the words are at line 2-3.')
    expect(wrong.message).toContain('evidence[2] (REQ-BIL-002, src/billing/refund.ts:2-3): These words are not in the file.')
    expect(wrong.details).toEqual({ evidence: [{ index: 0, problem: 'lines_wrong', places: [{ from: 2, to: 3 }], lines: 7 }, { index: 2, problem: 'quote_not_found', lines: 7 }] })
    expect(refusal(await tool(turn, 'propose_document', proposal({ evidence: [evidence('REQ-BIL-007')] }))).details).toEqual({ evidence: [{ index: 0, problem: 'anchor_not_found' }] })
    expect(await proposalsOf(turn)).toEqual([])

    const right = await tool(turn, 'propose_document', proposal())
    expect(right.isError).toBeUndefined()
    expect(said(right)).toContain('Its 2 pieces of evidence go with the suggestions that hold their rules. 2 of its 4 rules have no evidence (REQ-BIL-003; 1 without an id, which can have none).')
    const [stored] = await proposalsOf(turn)
    expect(stored).toMatchObject({ evidenceCount: 2, sources: [{ anchor: 'REQ-BIL-001', code: { path: 'src/billing/refund.ts', commit: head, state: 'checked' } }, { anchor: 'REQ-BIL-002', code: { lineFrom: 6, lineTo: 6, part: 'the rest' } }] })

    const { documentId, suggestionIds, sourcesLeft } = await create(turn, 'p1')
    expect(sourcesLeft).toBeUndefined()
    const chat = await w.call(P.editor, 'GET', `${org()}/agent-chats/${turn.chatId}`)
    expect(chat.body.messages[0].proposals[0]).toMatchObject({ evidenceCount: 2 })
    expect(JSON.stringify(chat.body)).not.toContain('approvalLimitInEuros')
    expect((await list(P.viewer, documentId, '?state=proposed')).map((s) => [s.anchor, s.code?.state])).toEqual([['REQ-BIL-001', 'checked'], ['REQ-BIL-002', 'checked']])
    expect(await list(P.viewer, documentId, '?state=active')).toEqual([])
    for (const id of suggestionIds) expect((await accept(id)).status).toBe(200)
    expect(ruleIdsOf(await markdownOf(documentId))).toEqual(['REQ-BIL-001', 'REQ-BIL-002', 'REQ-BIL-003'])
    const active = await list(P.viewer, documentId, '?state=active')
    expect(active.map((s) => [s.anchor, s.anchorText, s.source])).toEqual([['REQ-BIL-001', 'Refunds over 500 need approval.', 'agent'], ['REQ-BIL-002', 'Every other refund is paid at once.', 'agent']])
  })

  test('ids that the project gave before become the next ones, in the text and in the evidence; the same feature proposed again keeps its own', async () => {
    const projectId = await aProject()
    await aFeature(projectId, FEATURE('REQ-BIL-001: Invoices are numbered.', 'REQ-BIL-004: An invoice is never deleted.'), 'Invoices')
    const turn = await aTurn(projectId)
    const first = await tool(turn, 'propose_document', proposal())
    expect(said(first)).toContain('REQ-BIL-001 is now REQ-BIL-005, REQ-BIL-002 is now REQ-BIL-006, REQ-BIL-003 is now REQ-BIL-007. Use the new ones from here on.')
    const [p1] = await proposalsOf(turn)
    expect(p1!.markdown).toContain('- REQ-BIL-005: Refunds over 500 need approval.\n- REQ-BIL-006: Every other refund')
    expect(p1!.markdown).toContain('- REQ-BIL-007: See REQ-BIL-005 for the limit.')
    expect(p1!.sources.map((s: { anchor: string }) => s.anchor)).toEqual(['REQ-BIL-005', 'REQ-BIL-006'])
    // the next answer of the chat proposes it again with one more rule
    await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
    const next = await aTurn(projectId, turn.chatId)
    const again = await tool(next, 'propose_document', proposal({ markdown: `${p1!.markdown}- REQ-BIL-008: A refund is paid once.\n`, evidence: [evidence('REQ-BIL-005')] }))
    expect(again.isError).toBeUndefined()
    expect(said(again)).not.toContain('is now')
    expect(ruleIdsOf((await proposalsOf(next))[0]!.markdown)).toEqual(['REQ-BIL-005', 'REQ-BIL-006', 'REQ-BIL-007', 'REQ-BIL-008'])
    // another feature of the chat may not have them
    const other = await tool(next, 'propose_document', proposal({ title: 'Refunds', markdown: '## Requirements\n\n- REQ-BIL-008: Something else.\n', evidence: [] }))
    expect(said(other)).toContain('REQ-BIL-008 is now REQ-BIL-009')
  })

  test('RUL-1.3: what Reverse engineering writes of the shop: every rule keeps its id and its lines, through Create and accepting', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    for (const f of SHOP_FEATURES) {
      const made = await tool(turn, 'propose_document', { type: 'feature', title: f.title, name: f.name, ...(f.parent ? { parent: f.parent } : {}), summary: `The ${f.title} feature, from the code`, markdown: featureMarkdown(f), evidence: evidenceFor(SHOP, f) })
      expect([f.name, made.isError, said(made)]).toEqual([f.name, undefined, expect.stringMatching(/ pieces of evidence go with the suggestions that hold their rules\.$/)])
    }
    const proposals = await proposalsOf(turn)
    const pieces = proposals.flatMap((p) => p.sources as Array<{ anchor: string; code: { state: string; commit: string } }>)
    expect(pieces).toHaveLength(19)
    expect(pieces.every((s) => s.code.state === 'checked' && s.code.commit === head)).toBe(true)
    expect(new Set(pieces.map((s) => s.anchor)).size).toBe(14)

    // the checkout, created and accepted: the reader of the document sees the lines behind each rule
    const { documentId, suggestionIds } = await create(turn, `p${SHOP_FEATURES.findIndex((f) => f.name === 'checkout') + 1}`)
    for (const id of suggestionIds) expect((await accept(id)).status).toBe(200)
    const active = await list(P.viewer, documentId, '?state=active')
    expect([...new Set(active.map((s) => s.anchor))].sort()).toEqual(ruleIdsOf(await markdownOf(documentId)).sort())
    expect(active.filter((s) => s.anchor === 'REQ-CHK-001').map((s) => [s.code?.part, s.code?.lineFrom, s.code?.text])).toEqual([['the limit', 9, 'export const MAX_PER_LINE = 10'], ['the check', 17, "    const next = (line?.quantity ?? 0) + quantity\n    if (next > MAX_PER_LINE) throw new Error('too_many')"]])
  })

  test('an id written twice is refused; a note has no evidence; more than 200 pieces', async () => {
    const turn = await aTurn(await aProject())
    const twice = refusal(await tool(turn, 'propose_document', proposal({ markdown: '## Requirements\n\n- REQ-BIL-001: One.\n- REQ-BIL-001: Two.\n', evidence: [] })))
    expect([twice.code, twice.message]).toEqual(['invalid_input', 'markdown: REQ-BIL-001 is the id of more than one rule. Give each rule an id of its own.'])
    expect(refusal(await tool(turn, 'propose_document', { type: 'note', title: 'Limits', markdown: 'Five hundred.', summary: 's', evidence: [evidence('x')] })).code).toBe('invalid_input')
    expect(refusal(await tool(turn, 'propose_document', proposal({ evidence: Array.from({ length: 201 }, () => evidence('REQ-BIL-001')) }))).code).toBe('invalid_input')
    // a refused text takes no number
    const right = await tool(turn, 'propose_document', proposal())
    expect(said(right)).not.toContain('is now')
  })

  test('GitHub silent: the text is taken, the answer says what is not checked yet, and Create queues the check', async () => {
    const turn = await aTurn(await aProject())
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 503, body: { message: 'Unavailable' } })
    const res = await tool(turn, 'propose_document', proposal())
    expect(said(res)).toContain("2 pieces of evidence are not checked yet, because the repository's host did not answer; Nexgile checks them later.")
    const { documentId } = await create(turn, 'p1')
    expect((await list(P.viewer, documentId, '?state=proposed')).map((s) => s.code?.state)).toEqual(['unchecked', 'unchecked'])
    expect((await w.t.admin`select 1 from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`).length).toBe(1)
  })

  test('the repository is disconnected before Create: its evidence is left out and counted', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    await tool(turn, 'propose_document', proposal())
    await w.t.admin`delete from spec_project_repositories where project_id = ${projectId}`
    const { documentId, sourcesLeft } = await create(turn, 'p1')
    expect(sourcesLeft).toBe(2)
    expect(await list(P.viewer, documentId, '?state=proposed')).toEqual([])
  })

  test('the agent may not read the repository for the person: as if it were not connected', async () => {
    const turn = await aTurn(await aProject())
    await w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access, updated_by, updated_at) values (${A}, true, ${P.owner.userId}, now())
      on conflict (org_id) do update set agent_reads_person_access = true`
    try {
      const refused = refusal(await tool(turn, 'propose_document', proposal({ evidence: [evidence('REQ-BIL-001', { lineFrom: 5, lineTo: 5 })] })))
      expect(refused.details).toEqual({ evidence: [{ index: 0, problem: 'repository_not_connected' }] })
      expect(refused.message).not.toContain('line 2')
    } finally {
      await w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${A}`
    }
  })

  test('the kill switch off: the text and its ids are taken as they are, without evidence, and the answer says so', async () => {
    const projectId = await aProject()
    await aFeature(projectId, FEATURE('REQ-BIL-001: Invoices are numbered.'), 'Invoices')
    const turn = await aTurn(projectId)
    const res = await tool(turn, 'propose_document', proposal({ evidence: [evidence('REQ-BIL-001', { quote: 'never compared' })] }), off)
    expect(res.isError).toBeUndefined()
    expect(said(res)).toContain('Its evidence was not kept: evidence from code is turned off for now.')
    const [stored] = await proposalsOf(turn)
    expect([ruleIdsOf(stored!.markdown), stored!.sources, stored!.evidenceCount]).toEqual([['REQ-BIL-001', 'REQ-BIL-002', 'REQ-BIL-003'], undefined, undefined])
  })
})

describe('suggest_spec_change', () => {
  const RULES = FEATURE('REQ-BIL-001: Refunds over 500 need approval.', 'REQ-BIL-002: Every other refund is paid at once.')
  const change = (document: string, over: Record<string, unknown> = {}) => ({ document, kind: 'replace', quote: { exact: 'REQ-BIL-001: Refunds over 500 need approval.' }, text: 'REQ-BIL-001: Refunds over 500 euros need approval.', note: 'As the code says', evidence: [evidence('REQ-BIL-001')], ...over })

  test('evidence of the rule it changes: refused when wrong, kept when right, counted once accepted; a reworded rule keeps its id and evidence', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, RULES)
    const turn = await aTurn(projectId)
    expect(refusal(await tool(turn, 'suggest_spec_change', change(documentId, { evidence: [evidence('REQ-BIL-001', { lineFrom: 3, lineTo: 4 })] }))).message).toContain('the words are at line 2-3')
    expect(refusal(await tool(turn, 'suggest_spec_change', change(documentId, { evidence: [evidence('REQ-BIL-002')] }))).details).toEqual({ evidence: [{ index: 0, problem: 'anchor_unchanged' }] })
    expect(refusal(await tool(turn, 'suggest_spec_change', { document: documentId, kind: 'delete', quote: { exact: 'REQ-BIL-001: Refunds over 500 need approval.' }, note: 'n', evidence: [evidence('REQ-BIL-001')] })).code).toBe('invalid_input')
    expect((await w.t.admin`select 1 from spec_suggestions where document_id = ${documentId}`).length).toBe(0)
    const res = await tool(turn, 'suggest_spec_change', change(documentId))
    expect(said(res)).toContain('It has its piece of evidence, which counts once it is accepted.')
    expect((await list(P.viewer, documentId, '?state=active')).length).toBe(0)
    expect((await accept(res.structuredContent.suggestion.id)).status).toBe(200)
    expect((await list(P.viewer, documentId, '?state=active')).map((s) => [s.anchor, s.anchorText, s.code?.lineFrom])).toEqual([['REQ-BIL-001', 'Refunds over 500 euros need approval.', 2]])
    // a person words it anew
    await write(documentId, (await markdownOf(documentId)).replace('Refunds over 500 euros need approval.', 'A manager looks at every large repayment first.'))
    expect((await list(P.viewer, documentId, '?state=active')).map((s) => [s.anchor, s.anchorText])).toEqual([['REQ-BIL-001', 'A manager looks at every large repayment first.']])
  })

  test('an id that was given, one that the document has, and one left out: refused with the next free one, and no number is lost', async () => {
    const projectId = await aProject()
    await aFeature(projectId, FEATURE('REQ-BIL-007: Invoices are numbered.'), 'Invoices')
    const documentId = await aFeature(projectId, RULES)
    const turn = await aTurn(projectId)
    const add = (text: string) => tool(turn, 'suggest_spec_change', { document: documentId, kind: 'insert', at: 'end', text, note: 'One more rule' })
    const given = refusal(await add('- REQ-BIL-005: A refund is paid once.'))
    expect([given.code, given.message]).toEqual(['invalid_input', 'text: REQ-BIL-005 was given to another rule before, and an id is never used again. REQ-BIL-008 is the next free one. Nothing was suggested.'])
    expect(refusal(await add('- REQ-BIL-002: A refund is paid once.')).message).toBe('text: the document has another rule with the id REQ-BIL-002 already. REQ-BIL-008 is the next free one. Nothing was suggested.')
    expect(refusal(await tool(turn, 'suggest_spec_change', change(documentId, { text: 'Refunds over 500 euros need approval.', evidence: undefined }))).message).toContain('leaves out the id of a rule that stays (REQ-BIL-001)')
    // naming another rule is no use of its id, and an id that a refused call wrote is still free
    expect(refusal(await add('- REQ-BIL-008: A refund is paid once.\n- REQ-BIL-008: Twice.')).message).toContain('REQ-BIL-008 already')
    const right = await add('- REQ-BIL-008: A refund is paid once, unlike an invoice (REQ-BIL-007).')
    expect(right.isError).toBeUndefined()
    // rejected, its number is not given again
    expect((await reject(right.structuredContent.suggestion.id)).status).toBe(200)
    expect(refusal(await add('- REQ-BIL-008: Another rule.')).message).toContain('REQ-BIL-009 is the next free one')
    // a rule taken out with its id is no rule that stays
    expect((await tool(turn, 'suggest_spec_change', { document: documentId, kind: 'delete', quote: { exact: 'REQ-BIL-002: Every other refund is paid at once.' }, note: 'Gone' })).isError).toBeUndefined()
  })

  test('the kill switch off: the change is taken without evidence and its ids are not looked at', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, RULES)
    const res = await tool(await aTurn(projectId), 'suggest_spec_change', change(documentId, { text: 'Refunds over 500 euros need approval.' }), off)
    expect(said(res)).toContain('Its evidence was not kept: evidence from code is turned off for now.')
    expect(await list(P.viewer, documentId)).toEqual([])
  })
})

// ── Number the rules ────────────────────────────────────────────────────────

describe('Number the rules', () => {
  const number = async (documentId: string, who = P.editor, via: WorldApp = w) => via.call(who, 'POST', `${org()}/documents/${documentId}/rule-ids`)

  test('an id for every rule without one, as one suggestion; accepted, the text has them and nothing else changed', async () => {
    const projectId = await aProject()
    const text = `# Password reset\n\n## Overview\n\n- Not a rule.\n\n## Requirements\n\n- A link is sent.\n- [ ] A link works **once**.\n  - The second time an error is shown.\n\n1. A link lasts a day.\n\n## Behaviour and rules\n\nNobody resets the password of another person.\n\nThe cases are:\n\n- REQ-PR-004: An unknown address answers as a known one.\n\n## Out of scope\n\n- Phones.\n`
    const documentId = await aFeature(projectId, text, 'Password reset')
    const before = await markdownOf(documentId)
    const res = await number(documentId)
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    const out = NumberedRules.parse(res.body)
    expect([out.numbered, out.waiting, out.suggestion?.status]).toEqual([5, 0, 'pending'])
    // nothing in the text yet, and asking again makes no second suggestion
    expect(await markdownOf(documentId)).toBe(before)
    expect(NumberedRules.parse((await number(documentId, P.commenter)).body)).toEqual({ suggestion: null, numbered: 0, waiting: 5 })
    expect((await accept(out.suggestion!.id)).status).toBe(200)
    const after = await markdownOf(documentId)
    expect(ruleIdsOf(after)).toEqual(['REQ-PR-005', 'REQ-PR-006', 'REQ-PR-007', 'REQ-PR-008', 'REQ-PR-009', 'REQ-PR-004'])
    expect(after.replace(/REQ-PR-00[5-9]: /g, '')).toBe(before)
    expect(NumberedRules.parse((await number(documentId)).body)).toEqual({ suggestion: null, numbered: 0, waiting: 0 })
  })

  test('eight people number eight features at once: no id twice in the project; two on one document make one suggestion each or one', async () => {
    const projectId = await aProject()
    const documents: string[] = []
    for (let i = 0; i < 8; i++) documents.push(await aFeature(projectId, FEATURE('One.', 'Two.', 'Three.'), i % 2 ? 'Billing' : 'Bills', P.owner))
    const who = [P.editor, P.owner, P.admin, P.commenter]
    const made = await Promise.all([...documents.map((id, i) => number(id, who[i % 4])), number(documents[0]!, P.admin)])
    expect(made.map((r) => r.status)).toEqual(Array(9).fill(200))
    for (const r of made) if (r.body.suggestion) expect((await accept(r.body.suggestion.id)).status).toBe(200)
    const all = await Promise.all(documents.map(markdownOf))
    const ids = all.flatMap(ruleIdsOf)
    expect(ids.length).toBe(24)
    expect(new Set(ids).size).toBe(24)
    for (const text of all) expect(text.match(/REQ-/g)!.length).toBe(3)
  })

  test('a rejected suggestion gives no number back, and neither does a rule that was taken out', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, FEATURE('One.', 'Two.'), 'Tax')
    const first = NumberedRules.parse((await number(documentId)).body)
    expect((await reject(first.suggestion!.id)).status).toBe(200)
    const second = NumberedRules.parse((await number(documentId)).body)
    await accept(second.suggestion!.id)
    const ids = ruleIdsOf(await markdownOf(documentId))
    expect(ids.map((id) => Number(id.slice(-3)))).toEqual([3, 4])
    await write(documentId, FEATURE('Three.'))
    await accept(NumberedRules.parse((await number(documentId)).body).suggestion!.id)
    expect(ruleIdsOf(await markdownOf(documentId)).map((id) => Number(id.slice(-3)))).toEqual([5])
  })

  test('roles, another kind of document, another organisation, the kill switch', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, FEATURE('One.'))
    expect((await number(documentId, P.viewer)).status).toBe(403)
    expect((await number(documentId, P.stranger)).status).toBe(404)
    expect((await number(documentId, P.outsider)).status).toBe(404)
    expect((await w.call(null, 'POST', `${org()}/documents/${documentId}/rule-ids`)).status).toBe(401)
    expect((await number(Bun.randomUUIDv7())).status).toBe(404)
    expect((await number(documentId, P.editor, off)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.rule_evidence' } })
    const product = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'product', name: `product-${++n}`, title: 'Product' })
    expect((await number(product.body.id)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_feature' } })
    const empty = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'feature', name: `empty-${++n}`, title: 'Empty' })
    expect(NumberedRules.parse((await number(empty.body.id)).body)).toEqual({ suggestion: null, numbered: 0, waiting: 0 })
  })
})
