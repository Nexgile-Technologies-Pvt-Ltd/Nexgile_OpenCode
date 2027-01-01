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
 * - a document without ids, which is as it was before;
 * - RUL-2: how far each rule can be relied on: what the agent may say, who confirms, which change of words counts, and
 *   the same numbers in the document, on the project's home and in the agents' tools.
 *
 * - DBR-7: lines of a test as evidence: told apart, refused of a test that is switched off, what they make of a rule, and
 *   a test that contradicts a rule as a side of its open point.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ConfirmedRule, FeatureRuleList, NumberedRules, OpenPointList, ProjectHome, RequirementSource, RequirementSourceList } from '@nexgile/platform-client'
import { ruleIdsOf } from '@nexgile/spec-model/feature-rule-ids'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { signAppJwt } from '../../../../../../infra/dev/fake-github/keys.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../infra/dev/fake-github/server.ts'
import { addKnowledgeFile } from '../../../../test/helpers/knowledge-file.ts'
import { githubConfigOf } from '../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../test/helpers/github-world.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { loadSkillFixture, repositoryFileText } from '../../../../test/skill-harness/fixtures.ts'
import { evidenceFor, featureMarkdown, SHOP_FEATURES } from '../../../../test/skill-harness/reverse-engineering.ts'
import { readAllRules } from '../../../../test/helpers/skills-read.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { changeFlag } from '../../../flags/store.ts'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../../server.ts'
import { applyServerChange, startCollab, type CollabService } from '../../collab/index.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'
import { wordingKey } from '../../rule-certainty.ts'
import { confirmRule } from '../../rule-confirmations.ts'
import { EVIDENCE_CHECK_JOB } from '../jobs.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }
const SECRET_LINE = 'const approvalLimitInEuros = 500'
const REFUND = ['export function refund(amount: number): string {', `  ${SECRET_LINE}`, '  if (amount > approvalLimitInEuros) {', "    return 'approval'", '  }', "  return 'paid'", '}', ''].join('\n')

/** A limit that only a test checks, and one whose test somebody switched off. */
const COUPON_TEST = "import { expect, it } from 'vitest'\n\nit('takes at most three coupons', () => {\n  expect(() => redeem(['A', 'B', 'C', 'D'])).toThrow('too many coupons')\n})\n\nit.skip('a coupon lasts a year', () => {\n  expect(lastDay('2026-01-01')).toBe('2026-12-31')\n})\n"

const SHOP = loadSkillFixture('brownfield-shop')
const SHOP_FILES = Object.fromEntries(SHOP.repositoryFiles.filter((f) => f.startsWith('src/')).map((f) => [f, repositoryFileText(SHOP, SHOP.repository!, f)!]))

let gh: FakeGitHub
let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
/** With `specs.full_depth` on (DPH-1). */
let deep: WorldApp
let testsUnmarked: WorldApp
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
  // what Create makes with suggestions; with the switch on the page has its text at once, which the tests with both settings ask too
  w = await orgsWorld({ config: { github: githubConfigOf(gh) }, closed: ['specs.full_depth'] })
  c = await twoOrgs(w, 'rev')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'commenter', 'viewer', 'stranger', 'guest'] as const) {
    P[who] = await w.signIn(`rev-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_evidence', { enabled: false }], ['specs.full_depth', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await flags.start()
  off = w.app({ deps: { flags } })
  const noTests = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.test_evidence', { enabled: false }]])), logger: w.deps.logger })
  await noTests.start()
  testsUnmarked = w.app({ deps: { flags: noTests } })
  const depth = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.full_depth', { enabled: true, percent: 100 }]])), logger: w.deps.logger })
  await depth.start()
  deep = w.app({ deps: { flags: depth } })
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
  head = await pushFiles({ 'src/billing/refund.ts': REFUND, 'src/billing/fee.ts': 'export const lateFeePercent = 5\n', 'src/billing/coupons.test.ts': COUPON_TEST, ...SHOP_FILES })
}, 120_000)

afterAll(async () => {
  await collab?.close()
  const lines = w?.lines.join('\n') ?? ''
  const audits = JSON.stringify(await w.t.admin`select details from audit_events where action like 'specs.source.%' or action like 'specs.open_point.%'`)
  await w?.close()
  await gh?.stop()
  // no code and no path of a repository in a log line or an audit entry
  for (const text of ['approvalLimitInEuros', 'src/billing', 'lateFeePercent', 'src/checkout', 'MAX_PER_LINE', 'too many coupons']) for (const place of [lines, audits]) expect(place).not.toContain(text)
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

/** A streaming answer of the editor's chat in a project (of `chatId`, when given), with the project's rules read. */
async function aTurn(projectId: string, chatId?: string): Promise<Turn> {
  const chat = chatId ?? Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  if (!chatId) await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chat}, ${A}, ${projectId}, ${P.editor.userId})`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chat}, 'agent', 'streaming', 0.5)`
  await readAllRules(w.t.db, A, projectId, { chatId: chat, messageId })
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
/** Turns a switch on or off for everybody. */
const flip = async (key: string, isOn: boolean) => {
  await changeFlag(w.t.db, key, () => ({ enabled: isOn, percent: 100 }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'test' })
  await w.deps.flags.refresh()
}

async function create(turn: Turn, proposalId: string): Promise<{ documentId: string; suggestionIds: string[]; sourcesLeft?: number }> {
  await w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here it is.' where id = ${turn.messageId}`
  const res = await w.call(P.editor, 'POST', `${org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId })
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  const { created, suggestionIds, sourcesLeft } = res.body.proposal.applied
  return { documentId: created.id, suggestionIds: suggestionIds ?? [], ...(sourcesLeft === undefined ? {} : { sourcesLeft }) }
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
    const jobs = async () => ((await w.t.admin`select status from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId} order by id`) as Array<{ status: string }>).map((j) => j.status)
    expect(await jobs()).toEqual(['queued'])
    // one job for what is named before it begins, and another for what is named while it is at work (#2506)
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody({ lineFrom: 2, lineTo: 2, quote: SECRET_LINE }))).status).toBe(201)
    expect(await jobs()).toEqual(['queued'])
    await w.t.admin`update jobs set status = 'running', locked_by = 'evidence-test', locked_until = now() + interval '1 minute' where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody({ lineFrom: 3, lineTo: 3, quote: LIMIT.quote.split('\n')[1]! }))).status).toBe(201)
    expect(await jobs()).toEqual(['running', 'queued'])
    await w.t.admin`update jobs set status = 'done', locked_by = null, locked_until = null, finished_at = now() where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`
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

  test.each([['off', false], ['on', true]] as const)('RUL-1.3: what Reverse engineering writes of the shop: every rule keeps its id and its lines, through Create and accepting (specs.full_depth %s)', async (_, isDeep) => {
    if (isDeep) await flip('specs.full_depth', true)
    try {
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
    } finally {
      if (isDeep) await flip('specs.full_depth', false)
    }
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

  test("a feature in the form of a spec's requirements is refused, for its criteria could have no evidence; a few rules without an id are taken", async () => {
    const turn = await aTurn(await aProject())
    const story = '**User Story:** As a clerk, I want large refunds approved, so that nobody pays by mistake.'
    const markdown = `## Requirements\n\n### REQ-BIL-001: Large refunds need approval\n\n${story}\n\n#### Acceptance Criteria\n\n1. AC-BIL-001.1: WHEN a refund is over 500 THEN the billing SHALL ask for approval.\n2. AC-BIL-001.2: WHEN it is not THEN the billing SHALL pay it at once.\n`
    const { code, message } = refusal(await tool(turn, 'propose_document', proposal({ markdown, evidence: [evidence('REQ-BIL-001')] })))
    expect(code).toBe('invalid_input')
    expect(message).toStartWith('markdown: 3 of its 4 rules have no id, so no line of code can stand behind them.')
    expect(message).toContain('begins with an id of its own, such as "- REQ-BIL-001: …"')
    expect(await proposalsOf(turn)).toEqual([])
    // one of four has none, as the people of a project write it too
    expect((await tool(turn, 'propose_document', proposal())).isError).toBeUndefined()
  })

  test('DPH-1: with full depth on a requirement with its story and criteria is taken, each criterion with its own lines', async () => {
    const turn = await aTurn(await aProject())
    const deepText = (criteria: string) => `## Requirements\n\n### REQ-BIL-001: Large refunds need approval\n\n**User Story:** As a clerk, I want large refunds approved, so that nobody pays by mistake.\n\n#### Acceptance Criteria\n\n${criteria}\n`
    const markdown = deepText('1. WHEN a refund is over 500 THEN the billing SHALL ask for approval.\n2. WHEN it is not THEN the billing SHALL pay it at once.\n3. WHEN it was paid before THEN the billing SHALL refuse it.')
    const none = refusal(await tool(turn, 'propose_document', proposal({ markdown: markdown.replace('### REQ-BIL-001: ', '### Requirement 1: '), evidence: [evidence('AC-BIL-001.1')] }), deep))
    expect(none.code).toBe('source_refused')
    const right = await tool(turn, 'propose_document', proposal({ markdown, evidence: [evidence('AC-BIL-001.1'), evidence('AC-BIL-001.2', { ...PAID, lineTo: undefined })] }), deep)
    expect(said(right)).toContain('Its 2 pieces of evidence go with the suggestions that hold their rules. One rule (AC-BIL-001.3) names no source: it is marked as concluded,')
    const [proposed] = await proposalsOf(turn)
    const { documentId, suggestionIds } = await create(turn, proposed!.id)
    for (const id of suggestionIds) expect((await accept(id)).status).toBe(200)
    expect((await list(P.viewer, documentId, '?state=active')).map((x) => [x.anchor, x.kind]).sort()).toEqual([['AC-BIL-001.1', 'code'], ['AC-BIL-001.2', 'code'], ['AC-BIL-001.3', 'conclusion']])
    expect(parseFeatureRules(await markdownOf(documentId)).map((r) => [r.ref, r.kind ?? 'rule'])).toEqual([['REQ-BIL-001', 'requirement'], ['AC-BIL-001.1', 'criterion'], ['AC-BIL-001.2', 'criterion'], ['AC-BIL-001.3', 'criterion']])
  })

  test('DPH-1: the number of a requirement that another feature has is changed, and its criteria and their evidence go with it', async () => {
    const projectId = await aProject()
    await aFeature(projectId, FEATURE('REQ-BIL-001: One.', 'REQ-BIL-002: Two.'), 'Bills', P.owner)
    const turn = await aTurn(projectId)
    const markdown = '## Requirements\n\n### REQ-BIL-001: Large refunds\n\n#### Acceptance Criteria\n\n1. WHEN a refund is over 500 THEN the billing SHALL ask for approval.\n'
    const made = await tool(turn, 'propose_document', proposal({ markdown, evidence: [evidence('AC-BIL-001.1')] }), deep)
    expect(said(made)).toContain('REQ-BIL-001 is now REQ-BIL-003')
    const [proposed] = await proposalsOf(turn)
    expect(proposed!.markdown).toContain('### REQ-BIL-003: Large refunds')
    expect(proposed!.sources.map((x: { anchor: string }) => x.anchor)).toEqual(['AC-BIL-003.1'])
  })

  test.each([['off', false], ['on', true]] as const)('GitHub silent: the text is taken, the answer says what is not checked yet, and Create queues the check (specs.full_depth %s)', async (_, isDeep) => {
    if (isDeep) await flip('specs.full_depth', true)
    try {
      const turn = await aTurn(await aProject())
      gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 503, body: { message: 'Unavailable' } })
      const res = await tool(turn, 'propose_document', proposal())
      expect(said(res)).toContain("2 pieces of evidence are not checked yet, because the repository's host did not answer; Nexgile checks them later.")
      const { documentId } = await create(turn, 'p1')
      expect((await list(P.viewer, documentId, `?state=${isDeep ? 'active' : 'proposed'}`)).flatMap((s) => s.code?.state ?? [])).toEqual(['unchecked', 'unchecked'])
      expect((await w.t.admin`select 1 from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`).length).toBe(1)
    } finally {
      if (isDeep) await flip('specs.full_depth', false)
    }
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

test("the markers of an answer are taken out of a document's text, and the agent is told to name the lines as evidence", async () => {
  const projectId = await aProject()
  const turn = await aTurn(projectId)
  const marker = '[code:octo-org/alpha/src/billing/refund.ts:2]'
  const markdown = `## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval. \`${marker}\`\n- REQ-BIL-002: Every other refund is paid at once ${marker}.\n`
  const made = await tool(turn, 'propose_document', { type: 'feature', title: 'Billing', summary: 'From the code', markdown, evidence: [evidence('REQ-BIL-001')] })
  expect(said(made)).toContain('2 markers such as [code:…] were taken out of the text: they work in your answer only. Name the lines of code as evidence, and other sources as sources.')
  expect((await proposalsOf(turn))[0]!.markdown).toBe('## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n- REQ-BIL-002: Every other refund is paid at once.\n')
  const { documentId, suggestionIds } = await create(turn, 'p1')
  for (const id of suggestionIds) await accept(id)
  const change = await tool(await aTurn(projectId), 'suggest_spec_change', { document: documentId, kind: 'insert', at: 'end', text: `- REQ-BIL-003: A refund is paid once, by __main__. ${marker}`, note: 'One more rule' })
  expect(said(change)).toContain('A marker such as [code:…] was taken out of the text')
  await accept(change.structuredContent.suggestion.id)
  const text = await markdownOf(documentId)
  // as plain text, the name would be a bold "main"
  expect(text).toContain('REQ-BIL-003: A refund is paid once, by `__main__`.')
  expect(text).not.toContain('[code:')
  // a marker that is a word of the sentence gives its place to the document's title
  const named = await tool(await aTurn(projectId), 'suggest_spec_change', { document: documentId, kind: 'insert', at: 'end', text: `- REQ-BIL-004: A refund follows every rule of [doc:${documentId}#Requirements and rules], and one of no document of [doc:${crypto.randomUUID()}] (see ${marker}).`, note: 'One more rule' })
  await accept(named.structuredContent.suggestion.id)
  expect(await markdownOf(documentId)).toContain('REQ-BIL-004: A refund follows every rule of Billing, and one of no document of (see `src/billing/refund.ts:2`).')
})

describe('suggest_spec_change', () => {
  const RULES = FEATURE('REQ-BIL-001: Refunds over 500 need approval.', 'REQ-BIL-002: Every other refund is paid at once.')
  const change = (document: string, over: Record<string, unknown> = {}) => ({ document, kind: 'replace', quote: { exact: 'REQ-BIL-001: Refunds over 500 need approval.' }, text: 'REQ-BIL-001: Refunds over 500 euros need approval.', note: 'As the code says', evidence: [evidence('REQ-BIL-001')], ...over })

  test('evidence of the rule it changes: refused when wrong, kept when right, counted once accepted; a reworded rule keeps its id and evidence', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, RULES)
    const turn = await aTurn(projectId)
    expect(refusal(await tool(turn, 'suggest_spec_change', change(documentId, { evidence: [evidence('REQ-BIL-001', { lineFrom: 5, lineTo: 6 })] }))).message).toContain('the words are at line 2-3')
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

  test('DPH-1: a requirement in full depth gets its id in its heading, and a bullet among its criteria the next number', async () => {
    const projectId = await aProject()
    const text = `# Match\n\n## Requirements\n\n- One line.\n\n### Requirement 2: Match a line\n\n**User Story:** As a clerk, I want X\n\n#### Acceptance Criteria\n\n1. One\n2. Two\n\n### REQ-MAT-007: Take it back\n\n#### Acceptance Criteria\n\n- One\n- AC-MAT-007.4: Four\n- Two\n`
    const documentId = await aFeature(projectId, text, 'Match', P.owner)
    const before = await markdownOf(documentId)
    const out = NumberedRules.parse((await number(documentId)).body)
    expect([out.numbered, out.waiting]).toEqual([4, 0])
    expect(await markdownOf(documentId)).toBe(before)
    expect(NumberedRules.parse((await number(documentId)).body)).toEqual({ suggestion: null, numbered: 0, waiting: 4 })
    expect((await accept(out.suggestion!.id)).status).toBe(200)
    const after = await markdownOf(documentId)
    expect(after).toBe(before.replace('- One line.', '- REQ-MAT-008: One line.').replace('Requirement 2: ', 'REQ-MAT-009: ').replace('- One\n', '- AC-MAT-007.5: One\n').replace('- Two\n', '- AC-MAT-007.6: Two\n'))
    expect(NumberedRules.parse((await number(documentId)).body)).toEqual({ suggestion: null, numbered: 0, waiting: 0 })
    // refused, the heading is what it was
    const other = await aFeature(projectId, text.replace('REQ-MAT-007', 'REQ-MAT-020').replace('AC-MAT-007.4', 'AC-MAT-020.4'), 'Match two', P.owner)
    const had = await markdownOf(other)
    expect((await reject(NumberedRules.parse((await number(other)).body).suggestion!.id)).status).toBe(200)
    expect(await markdownOf(other)).toBe(had)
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

// ── how far a rule can be relied on ─────────────────────────────────────────

describe('DPH-4: a rule for which the agent names nothing', () => {
  const NONE = 'The agent named no source for it.'
  const WHY = 'The limit of the bank is the only one in the code.'
  const CRITERIA = ['WHEN a refund is over 500 THEN the billing SHALL ask for approval.', 'WHEN it is not THEN the billing SHALL pay it at once.', 'WHEN it was paid before THEN the billing SHALL refuse it.', 'IF the bank does not answer THEN the billing SHALL try again.']
  const page = (criteria = CRITERIA, more = '') => `## Requirements\n\n### REQ-BIL-001: Large refunds need approval\n\n**User Story:** As a clerk, I want large refunds approved, so that nobody pays by mistake.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n${more}`
  const HANDBOOK = 'Every refund over 500 euros is approved by the head of billing.'
  const evidence = (rule: string) => ({ rule, ...LIMIT })
  beforeAll(() => flip('specs.full_depth', true))
  afterAll(() => flip('specs.full_depth', false))

  const aFile = (projectId: string) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name: 'Handbook.md', createdBy: P.owner.userId, chunks: [{ path: ['Refunds'], text: HANDBOOK }] })
  const propose = (turn: Turn, over: Record<string, unknown>, via?: Pick<WorldApp, 'fetch'>) => tool(turn, 'propose_document', { type: 'feature', title: 'Billing', summary: 'What the billing does', markdown: page(), ...over }, via)
  const named = (proposal: Record<string, any> | undefined) => (proposal?.sources ?? []).map((s: Record<string, unknown>) => [s.anchor, 'code' in s ? 'code' : 'concluded' in s ? s.concluded : 'file'])
  const states = async (documentId: string) => {
    const res = await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)
    return FeatureRuleList.parse(res.body).items.filter((r) => r.inText && r.certainty).map((r) => [r.ref, r.certainty!.state, r.certainty!.reason, r.certainty!.evidence.told ?? 0])
  }
  const deepPage = async (over: (fileId: string) => Record<string, unknown> = () => ({})) => {
    const projectId = await aProject([])
    const fileId = await aFile(projectId)
    const turn = await aTurn(projectId)
    const made = await propose(turn, over(fileId))
    expect([made.isError, said(made)]).toEqual([undefined, expect.any(String)])
    const [proposal] = await proposalsOf(turn)
    return { projectId, fileId, turn, made, proposal, documentId: (await create(turn, 'p1')).documentId }
  }

  test('each says so at its line, on the card, on the page and in the answer; what has a file, a line of code or a reason of its own does not', async () => {
    const { made, proposal, documentId } = await deepPage((fileId) => ({ sources: [{ anchor: 'AC-BIL-001.1', fileId, quote: HANDBOOK }], states: [{ rule: 'AC-BIL-001.2', state: 'concluded', reason: WHY }] }))
    expect(said(made)).toContain('One rule is marked as concluded, with your reason. 2 rules (AC-BIL-001.3, AC-BIL-001.4) name no source: each is marked as concluded, so that the person sees that nobody asked for them. Do not write them again for that.')
    // nobody named code, so nothing is said of rules without it
    expect(said(made)).not.toContain('no evidence')
    expect(proposal).toMatchObject({ sourceCount: 1, concludedCount: 3 })
    expect(named(proposal)).toEqual([['AC-BIL-001.1', 'file'], ['AC-BIL-001.2', WHY], ['AC-BIL-001.3', NONE], ['AC-BIL-001.4', NONE]])
    expect(await states(documentId)).toEqual([['AC-BIL-001.1', 'without_evidence', null, 1], ['AC-BIL-001.2', 'concluded', WHY, 0], ['AC-BIL-001.3', 'concluded', NONE, 0], ['AC-BIL-001.4', 'concluded', NONE, 0]])
  })

  test('WLK-1: the home of a product without code says nothing of code; once a repository is connected it says how sure the rules are', async () => {
    const { projectId, documentId } = await deepPage((fileId) => ({ sources: [{ anchor: 'AC-BIL-001.1', fileId, quote: HANDBOOK }] }))
    const home = async () => ProjectHome.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/home`)).body).rules
    const list = async () => FeatureRuleList.parse((await w.call(P.viewer, 'GET', `${org()}/documents/${documentId}/rules`)).body)
    expect((await states(documentId)).map((s) => s[1])).toContain('concluded')
    expect(await home()).toBeNull()
    // #2231: and beside the criteria of its pages neither; what a person confirmed is counted all the same
    const before = await list()
    expect(before).toMatchObject({ withoutCode: true, certainty: { concluded: 3, withoutEvidence: 1 } })
    const { id, text } = before.items.find((r) => r.ref === 'AC-BIL-001.2')!
    expect((await w.call(P.owner, 'PUT', `${org()}/documents/${documentId}/rules/${id}/confirmation`, { text })).status).toBe(200)
    expect(await home()).toEqual({ features: 1, counts: { read: 0, concluded: 2, observed: 0, confirmed: 1, withoutEvidence: 1 }, withoutCode: true })
    await w.t.db.withOrg(A, (tx) => connectRepository(tx, sctx, { userId: P.owner.userId, source: 'person' }, projectId, { gitRepositoryId: git.alpha }), { userId: P.owner.userId })
    expect(await home()).toEqual({ features: 1, counts: { read: 0, concluded: 2, observed: 0, confirmed: 1, withoutEvidence: 1 } })
    expect(await list()).not.toHaveProperty('withoutCode')
  })

  test('a page for which nothing at all is named: every rule, and no title of a requirement; in the language of the project', async () => {
    const { proposal, documentId } = await deepPage(() => ({ markdown: page(CRITERIA.slice(0, 2), '\n## Rules\n\n- REQ-BIL-002: A refund is in euros.\n') }))
    expect(named(proposal)).toEqual([['AC-BIL-001.1', NONE], ['AC-BIL-001.2', NONE], ['REQ-BIL-002', NONE]])
    expect((await states(documentId)).map((s) => s.slice(0, 2))).toEqual([['AC-BIL-001.1', 'concluded'], ['AC-BIL-001.2', 'concluded'], ['REQ-BIL-002', 'concluded']])
    const projectId = await aProject([])
    const saved = await w.call(P.owner, 'PUT', `${org()}/spec-projects/${projectId}/writing-standard`, { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'de' })
    expect([saved.status, saved.body?.error ?? null]).toEqual([200, null])
    const turn = await aTurn(projectId)
    await propose(turn, {})
    expect(named((await proposalsOf(turn))[0]).map((s: string[]) => s[1])).toEqual(Array(4).fill('Der Agent hat keine Quelle dafür genannt.'))
  })

  test('a page in pieces: the mark goes once a later piece names a source for the rule', async () => {
    const projectId = await aProject([])
    const fileId = await aFile(projectId)
    const turn = await aTurn(projectId)
    await propose(turn, { markdown: page(CRITERIA.slice(0, 2)) })
    expect(named((await proposalsOf(turn))[0])).toEqual([['AC-BIL-001.1', NONE], ['AC-BIL-001.2', NONE]])
    const second = await propose(turn, { goesOn: true, markdown: '## Requirements\n\n### REQ-BIL-002: Small refunds\n\n**User Story:** As a clerk, I want small refunds paid, so that nobody waits.\n\n#### Acceptance Criteria\n\n1. WHEN a refund is small THEN the billing SHALL pay it.\n', sources: [{ anchor: 'AC-BIL-001.1', fileId, quote: HANDBOOK }] })
    expect([second.isError, said(second)]).toEqual([undefined, expect.stringContaining('2 rules (AC-BIL-001.2, AC-BIL-002.1) name no source')])
    const [proposal] = await proposalsOf(turn)
    expect(named(proposal)).toEqual([['AC-BIL-001.1', 'file'], ['AC-BIL-001.2', NONE], ['AC-BIL-002.1', NONE]])
    expect(proposal).toMatchObject({ sourceCount: 1, concludedCount: 2 })
  })

  test('a criterion that a suggestion adds; one whose words it changes, or that has a source, gets no mark', async () => {
    const { documentId, fileId, projectId } = await deepPage((id) => ({ sources: CRITERIA.map((_, i) => ({ anchor: `AC-BIL-001.${i + 1}`, fileId: id, quote: HANDBOOK })) }))
    const turn = await aTurn(projectId)
    const suggest = async (over: Record<string, unknown>) => {
      const made = await tool(turn, 'suggest_spec_change', { document: documentId, note: 'n', ...over })
      expect([made.isError, said(made)]).toEqual([undefined, expect.any(String)])
      expect((await accept(made.structuredContent.suggestion.id)).status).toBe(200)
      return said(made)
    }
    const added = await suggest({ kind: 'insert', quote: { exact: CRITERIA[3] }, text: '\n5. IF a refund is refused THEN the billing SHALL say why.\n6. WHEN a refund is paid THEN the billing SHALL send a receipt.', sources: [{ anchor: 'AC-BIL-001.6', fileId, quote: HANDBOOK }] })
    expect(added).toContain('It has its source, which counts once it is accepted. One rule names no source: it is marked as concluded, so that the person sees that nobody asked for it.')
    const reworded = await suggest({ kind: 'replace', quote: { exact: 'pay it at once' }, text: 'pay it on the same day' })
    expect(reworded).not.toContain('names no source')
    const now = await states(documentId)
    expect(now.map((s) => s[1])).toEqual(['without_evidence', 'without_evidence', 'without_evidence', 'without_evidence', 'concluded', 'without_evidence'])
    expect(now.map((s) => s[3])).toEqual([1, 1, 1, 1, 0, 1])
  })

  test('a person who names a source for it, of any kind, takes the mark away; the reason of an agent stays beside a file', async () => {
    const { documentId, fileId } = await deepPage(() => ({ states: [{ rule: 'AC-BIL-001.2', state: 'concluded', reason: WHY }] }))
    for (const anchor of ['AC-BIL-001.1', 'AC-BIL-001.2']) expect((await w.call(P.editor, 'POST', sources(documentId), { anchor, target: { kind: 'knowledge', fileId, quote: HANDBOOK } })).status).toBe(201)
    expect(await states(documentId)).toEqual([['AC-BIL-001.1', 'without_evidence', null, 1], ['AC-BIL-001.2', 'concluded', WHY, 1], ['AC-BIL-001.3', 'concluded', NONE, 0], ['AC-BIL-001.4', 'concluded', NONE, 0]])
    expect((await list(P.viewer, documentId, '?state=active')).filter((x) => x.anchor === 'AC-BIL-001.1').map((x) => x.kind)).toEqual(['knowledge'])
  })

  test('with lines of code for some of them, and nothing of it where it is turned off', async () => {
    const turn = await aTurn(await aProject())
    const made = await propose(turn, { evidence: [evidence('AC-BIL-001.1')] })
    expect(said(made)).toContain('3 rules (AC-BIL-001.2, AC-BIL-001.3, AC-BIL-001.4) name no source')
    expect(said(made)).not.toContain('no evidence')
    for (const key of ['specs.full_depth', 'specs.rule_certainty', 'specs.requirement_sources']) {
      await flip(key, false)
      try {
        const other = await aTurn(await aProject([]))
        const res = await propose(other, { markdown: FEATURE('REQ-BIL-001: Refunds over 500 need approval.') })
        expect([key, res.isError, said(res).includes('name no source'), named((await proposalsOf(other))[0])]).toEqual([key, undefined, false, []])
      } finally {
        await flip(key, true)
      }
    }
  })
})

describe('RUL-2: read, concluded, confirmed', () => {
  const LIMITS = 'Refunds over 500 need approval.'
  const THREE = FEATURE(`REQ-BIL-001: ${LIMITS}`, 'REQ-BIL-002: Every other refund is paid at once.', 'REQ-BIL-003: The limit is there because of the bank.')
  const WHY = 'The names of the constant and of the function, and no comment.'
  const rulesPath = (documentId: string, orgId = A) => `/api/v1/orgs/${orgId}/documents/${documentId}/rules`
  async function rules(documentId: string, who = P.viewer) {
    const res = await w.call(who, 'GET', rulesPath(documentId))
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
    return FeatureRuleList.parse(res.body)
  }
  const states = async (documentId: string) => (await rules(documentId)).items.filter((r) => r.inText).map((r) => [r.ref ?? r.text, r.certainty!.state])
  const rule = async (documentId: string, ref: string) => (await rules(documentId)).items.find((r) => r.ref === ref)!
  const confirm = (documentId: string, r: { id: string; text: string }, who: Person | null = P.editor, text = r.text) => w.call(who, 'PUT', `${rulesPath(documentId)}/${r.id}/confirmation`, { text })
  const takeBack = (documentId: string, ruleId: string, who: Person | null = P.editor) => w.call(who, 'DELETE', `${rulesPath(documentId)}/${ruleId}/confirmation`)
  const change = async (documentId: string, from: string, to: string) => {
    const text = await markdownOf(documentId)
    expect(text).toContain(from)
    await write(documentId, text.replace(from, () => to))
  }
  /** A feature with a rule that was read, one that was concluded and one of which nobody said anything, as the agent's proposal makes it. */
  async function threeRules(projectId: string): Promise<string> {
    const turn = await aTurn(projectId)
    const made = await tool(turn, 'propose_document', {
      type: 'feature',
      title: 'Billing',
      summary: 'From the code',
      markdown: THREE.slice(THREE.indexOf('## Requirements')),
      evidence: [evidence('REQ-BIL-001')],
      states: [{ rule: 'REQ-BIL-001', state: 'read' }, { rule: 'REQ-BIL-002', state: 'concluded', reason: WHY }],
    })
    expect([made.isError, said(made)]).toEqual([undefined, expect.stringContaining('One rule is marked as concluded, with your reason. 1 of its 3 rules has no evidence (REQ-BIL-003).')])
    expect((await proposalsOf(turn))[0]).toMatchObject({ evidenceCount: 1, concludedCount: 1 })
    const { documentId, suggestionIds } = await create(turn, 'p1')
    expect((await rules(documentId)).items.filter((r) => r.certainty!.state !== 'without_evidence')).toEqual([])
    for (const id of suggestionIds) expect((await accept(id)).status).toBe(200)
    return documentId
  }

  test('what the agent proposes: read by its lines, concluded with its reason, the rest without evidence; the same numbers everywhere', async () => {
    const projectId = await aProject()
    const documentId = await threeRules(projectId)
    const list = await rules(documentId)
    expect(list.items.map((r) => [r.ref, r.certainty])).toEqual([
      ['REQ-BIL-001', { state: 'read', reason: null, confirmation: null, evidence: { pieces: 1, unchecked: 0, changed: 0, earlierWording: 0, tests: 0, testsOff: 0, onlyTests: false, readText: null } }],
      ['REQ-BIL-002', { state: 'concluded', reason: WHY, confirmation: null, evidence: { pieces: 0, unchecked: 0, changed: 0, earlierWording: 0, tests: 0, testsOff: 0, onlyTests: false, readText: null } }],
      ['REQ-BIL-003', { state: 'without_evidence', reason: null, confirmation: null, evidence: { pieces: 0, unchecked: 0, changed: 0, earlierWording: 0, tests: 0, testsOff: 0, onlyTests: false, readText: null } }],
    ])
    expect((await confirm(documentId, list.items[2]!)).status).toBe(200)
    const counts = { read: 1, concluded: 1, observed: 0, confirmed: 1, withoutEvidence: 0 }
    expect((await rules(documentId)).certainty).toEqual(counts)
    // the project's home, the report's tool and the document's text say the same
    const home = await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/home`)
    expect(ProjectHome.parse(home.body).rules).toEqual({ features: 1, counts })
    const turn = await aTurn(projectId)
    const [key] = (await w.t.admin`select key from spec_projects where id = ${projectId}`) as Array<{ key: string }>
    const coverage = await tool(turn, 'get_code_coverage', { project: key!.key })
    expect(coverage.structuredContent.rules).toEqual({ features: 1, counts })
    expect(said(coverage)).toContain('Rules of 1 feature document: 3 rules: 1 read, 1 concluded, 1 confirmed.')
    const text = await tool(turn, 'read_spec_document', { document: documentId })
    expect(text.structuredContent.ruleCertainty).toEqual({ counts, rules: [{ ref: 'REQ-BIL-002', state: 'concluded', reason: WHY }, { ref: 'REQ-BIL-003', state: 'confirmed' }], total: 2 })
    expect(said(text)).toContain('3 rules: 1 read, 1 concluded, 1 confirmed._')
    expect(said(text)).toContain(`- REQ-BIL-002: ${WHY}\nConfirmed by a person: REQ-BIL-003.\nThe others were read in the code.`)
    expect(text.structuredContent.markdown).not.toContain('concluded')
    // the conclusion is among the sources, and who can edit takes it away
    const [conclusion] = (await list_(documentId)).filter((s) => s.kind === 'conclusion')
    expect(conclusion).toMatchObject({ anchor: 'REQ-BIL-002', quote: WHY, readable: true, source: 'agent' })
    expect((await w.call(P.editor, 'DELETE', `${sources(documentId)}/${conclusion!.id}`)).status).toBe(204)
    expect((await rule(documentId, 'REQ-BIL-002')).certainty!.state).toBe('without_evidence')
  })
  const list_ = (documentId: string) => list(P.viewer, documentId, '?state=active')

  test('an agent cannot call a rule read without its lines, cannot confirm one, and must say why it concluded one', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, THREE)
    const turn = await aTurn(projectId)
    const to = 'REQ-BIL-003: The limit is there because of the law.'
    const suggest = (over: Record<string, unknown>) => tool(turn, 'suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: 'REQ-BIL-003: The limit is there because of the bank.' }, text: to, note: 'As the code says', ...over })
    const why = async (over: Record<string, unknown>) => {
      const r = refusal(await suggest(over))
      return [r.code, r.message] as const
    }
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'confirmed' }] })).toEqual(['invalid_input', expect.stringContaining('only a person confirms a rule')])
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'read' }] })).toEqual(['invalid_input', expect.stringContaining('no evidence in this call is for REQ-BIL-003')])
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'read' }], evidence: [evidence('REQ-BIL-001')] })).toEqual(['invalid_input', expect.stringContaining('no evidence in this call is for REQ-BIL-003')])
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'concluded' }] })).toEqual(['invalid_input', expect.stringContaining('needs the reason in one sentence')])
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: 'x'.repeat(301) }] })).toEqual(['invalid_input', expect.any(String)])
    expect(await why({ states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: WHY }, { rule: 'req-bil-003', state: 'concluded', reason: WHY }] })).toEqual(['invalid_input', expect.stringContaining('has a state in this call already')])
    const elsewhere = refusal(await suggest({ states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: WHY }, { rule: 'REQ-BIL-001', state: 'concluded', reason: WHY }] }))
    expect(elsewhere.details).toEqual({ states: [{ index: 1, problem: 'anchor_unchanged' }] })
    expect(elsewhere.message).toContain('states[1] (REQ-BIL-001): Your text leaves this place as it was')
    // rules are a feature's
    const product = await w.call(P.editor, 'POST', `${org()}/spec-projects/${projectId}/documents`, { kind: 'product', name: `product-${++n}`, title: 'Product' })
    await write(product.body.id, '# Product\n\nWe sell shoes.\n')
    expect(refusal(await tool(turn, 'suggest_spec_change', { document: product.body.id, kind: 'replace', quote: { exact: 'We sell shoes.' }, text: 'We sell boots.', note: 'n', states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: WHY }] })).message).toContain('only the rules of a feature document have one')
    expect((await w.t.admin`select 1 from spec_suggestions where document_id in (${documentId}, ${product.body.id})`).length).toBe(0)
    // a right one waits with its suggestion, and counts once a person accepts it
    const right = await suggest({ states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: `  ${WHY}  ` }] })
    expect(said(right)).toContain('One rule is marked as concluded, with your reason.')
    expect((await states(documentId)).map((s) => s[1])).toEqual(['without_evidence', 'without_evidence', 'without_evidence'])
    expect((await accept(right.structuredContent.suggestion.id)).status).toBe(200)
    expect((await rule(documentId, 'REQ-BIL-003')).certainty).toMatchObject({ state: 'concluded', reason: WHY })
  })

  test('who may confirm: a person who edits the document, also while it is approved; no token, no other role, nobody else', async () => {
    const documentId = await aFeature(await aProject(), THREE)
    const [one] = (await rules(documentId)).items
    for (const [who, status] of [[P.viewer, 403], [P.commenter, 403], [P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      expect([who?.email, (await confirm(documentId, one!, who)).status]).toEqual([who?.email, status])
      expect((await takeBack(documentId, one!.id, who)).status).toBe(status)
    }
    // every kind of token: a person's own with every scope, and an agent's turn
    const minted = async (kind: 'personal' | 'service') => {
      const token = { kind, userId: kind === 'personal' ? P.owner.userId : null, name: 'All of it', scopes: ['org:read', 'specs:read', 'specs:write', 'specs:approve'], serviceRole: kind === 'service' ? ('admin' as const) : null, createdBy: P.owner.userId, createdAt: new Date(w.clock.now), expiresAt: new Date(w.clock.now + 86_400_000) }
      return (await w.t.db.withOrg(A, (tx) => insertToken(tx, token), { userId: P.owner.userId })).token
    }
    for (const token of [(await aTurn(await aProject())).token, await minted('personal'), await minted('service')]) {
      for (const [method, body] of [['PUT', { text: one!.text }], ['DELETE', undefined]] as const) {
        const res = await w.fetch(`${BASE}${rulesPath(documentId)}/${one!.id}/confirmation`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
        expect(res.status).toBe(401)
      }
    }
    // and whatever reaches the service without being a person
    for (const source of ['api', 'agent', 'automation', 'mcp'] as const) {
      const actor = { userId: P.owner.userId, source } as Parameters<typeof confirmRule>[3]
      const principal = { kind: 'user', userId: P.owner.userId } as unknown as Parameters<typeof confirmRule>[2]
      await expect(w.t.db.withOrg(A, (tx) => confirmRule(tx, { audit: w.deps.auditSink }, principal, actor, documentId, one!.id, { text: one!.text }, new Date()), { userId: P.owner.userId })).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect((await rules(documentId)).certainty).toEqual({ read: 0, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 3 })
    for (const who of [P.editor, P.admin, P.owner]) {
      const res = await confirm(documentId, one!, who)
      expect([res.status, res.body?.error ?? null]).toEqual([200, null])
      // the first one stays
      expect(ConfirmedRule.parse(res.body)).toMatchObject({ ruleId: one!.id, certainty: { state: 'confirmed', confirmation: { by: P.editor.userId, text: LIMITS, current: true } }, counts: { confirmed: 1, withoutEvidence: 2 } })
    }
    const verbs = (await w.t.admin`select action, details from audit_events where target_id = ${one!.id} order by id`) as Array<{ action: string; details: unknown }>
    expect(verbs.map((v) => v.action)).toEqual(['specs.rule.confirmed'])
    expect(JSON.stringify(verbs)).not.toContain('approval')
    expect((await takeBack(documentId, one!.id, P.admin)).body).toMatchObject({ certainty: { state: 'without_evidence', confirmation: null } })
    expect((await takeBack(documentId, one!.id, P.admin)).status).toBe(200)
    expect((await w.t.admin`select action from audit_events where target_id = ${one!.id} order by id`).map((v: unknown) => (v as { action: string }).action)).toEqual(['specs.rule.confirmed', 'specs.rule.unconfirmed'])
  })

  test('a confirmation is of words: spaces and capital letters keep it, 5 to 7 does not, and the old words back bring it back', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: A buyer has at most 5 of an article.', 'REQ-BIL-002: ONLY An Owner pays.'))
    const [one, two] = (await rules(documentId)).items
    await confirm(documentId, one!)
    await confirm(documentId, two!)
    await change(documentId, 'A buyer has at most 5 of an article.', 'a Buyer has  at most 5 of an Article.')
    await change(documentId, 'ONLY An Owner pays.', 'Only an owner pays.')
    expect((await rules(documentId)).certainty!.confirmed).toBe(2)
    await change(documentId, 'at most 5', 'at most 7')
    const after = await rule(documentId, 'REQ-BIL-001')
    expect(after.id).toBe(one!.id)
    expect(after.certainty).toMatchObject({ state: 'without_evidence', confirmation: { by: P.editor.userId, text: 'A buyer has at most 5 of an article.', current: false } })
    // whoever looks at a page that still shows the old words confirms nothing
    expect((await confirm(documentId, one!)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'reworded' } })
    await change(documentId, 'at most 7', 'at most 5')
    expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'confirmed', confirmation: { current: true } })
    await change(documentId, 'at most 5', 'at most 7')
    expect((await confirm(documentId, await rule(documentId, 'REQ-BIL-001'), P.admin)).body).toMatchObject({ certainty: { state: 'confirmed', confirmation: { by: P.admin.userId } } })
    // a rule that left the text, one of another document, and one that never was
    await change(documentId, '- REQ-BIL-002: Only an owner pays.\n', '')
    expect((await confirm(documentId, two!)).body.error).toMatchObject({ code: 'conflict', details: { reason: 'not_in_text' } })
    const other = await aFeature(await aProject(), THREE)
    expect((await confirm(other, one!)).status).toBe(404)
    expect((await confirm(documentId, { id: Bun.randomUUIDv7(), text: 'x' })).status).toBe(404)
    expect((await confirm(documentId, one!, P.editor, 'x'.repeat(4001))).body.error.code).toBe('validation_failed')
    expect((await confirm(documentId, one!, P.editor, '')).status).toBeGreaterThanOrEqual(400)
  })

  describe('SCP-10: a rule that names a value', () => {
    const NAMED = 'Refunds over {Limit} need approval.'
    const KEPT = `${NAMED} (Limit: 500; BANK: 250)`
    const WITH_VALUE = FEATURE(`REQ-BIL-001: ${NAMED}\n  _Value: Limit: 500; BANK: 250_`, 'REQ-BIL-002: Every other refund is paid at once.')

    test('is kept with what the value is: another number for one customer takes its confirmation and its lines, the old one brings them back', async () => {
      const documentId = await aFeature(await aProject(), WITH_VALUE)
      const one = await rule(documentId, 'REQ-BIL-001')
      expect(one.text).toBe(KEPT)
      expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).status).toBe(201)
      expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'read', evidence: { pieces: 1, earlierWording: 0 } })
      expect((await confirm(documentId, one)).status).toBe(200)
      await change(documentId, 'BANK: 250', 'BANK: 300')
      const after = await rule(documentId, 'REQ-BIL-001')
      expect([after.id, after.text]).toEqual([one.id, KEPT.replace('250', '300')])
      expect(after.certainty).toMatchObject({ state: 'without_evidence', evidence: { earlierWording: 1 }, confirmation: { text: KEPT, current: false } })
      expect((await confirm(documentId, one)).body.error).toMatchObject({ details: { reason: 'reworded' } })
      await change(documentId, 'BANK: 300', 'BANK: 250')
      expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'confirmed', confirmation: { current: true } })
    })

    test('from before it was kept so is read again, and what was said of it stays', async () => {
      const documentId = await aFeature(await aProject(), WITH_VALUE)
      const one = await rule(documentId, 'REQ-BIL-001')
      await w.call(P.editor, 'POST', sources(documentId), codeBody())
      await confirm(documentId, one)
      const old = wordingKey(NAMED)
      await w.t.admin`update feature_rules set text = ${NAMED}, text_key = null, confirmed_text = ${NAMED}, confirmed_key = ${old} where id = ${one.id}`
      await w.t.admin`update requirement_sources set wording_key = ${old} where document_id = ${documentId}`
      const after = await rule(documentId, 'REQ-BIL-001')
      expect([after.id, after.text]).toEqual([one.id, KEPT])
      expect(after.certainty).toMatchObject({ state: 'confirmed', evidence: { earlierWording: 0 }, confirmation: { by: P.editor.userId, text: KEPT, current: true } })
      expect((await takeBack(documentId, one.id)).body).toMatchObject({ certainty: { state: 'read' } })
    })
  })

  test('lines and conclusions are of words too: a reworded rule is no longer read, and named again it is, with nothing twice', async () => {
    const projectId = await aProject()
    const documentId = await threeRules(projectId)
    // the rules are read from the text after each change, as somebody opens the page or a job does it
    expect(await states(documentId)).toHaveLength(3)
    await change(documentId, LIMITS, 'Refunds over 700 need approval.')
    await change(documentId, 'Every other refund is paid at once.', 'Every other refund is paid in a week.')
    expect(await states(documentId)).toEqual([['REQ-BIL-001', 'without_evidence'], ['REQ-BIL-002', 'without_evidence'], ['REQ-BIL-003', 'without_evidence']])
    expect((await rule(documentId, 'REQ-BIL-001')).certainty!.evidence).toEqual({ pieces: 1, unchecked: 0, changed: 0, earlierWording: 1, tests: 0, testsOff: 0, onlyTests: false, readText: LIMITS })
    // the agent corrects the first with the same lines, and concludes the second for the same reason
    const turn = await aTurn(projectId)
    for (const [from, to, over, answer] of [
      ['REQ-BIL-001: Refunds over 700 need approval.', 'REQ-BIL-001: Refunds over 500 euros need approval.', { evidence: [evidence('REQ-BIL-001')], states: [{ rule: 'REQ-BIL-001', state: 'read' }] }, 'It '],
      ['REQ-BIL-002: Every other refund is paid in a week.', 'REQ-BIL-002: Every other refund is paid at night.', { states: [{ rule: 'REQ-BIL-002', state: 'concluded', reason: WHY }] }, ' One rule is marked as concluded, with your reason.'],
    ] as const) {
      const res = await tool(turn, 'suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: from }, text: to, note: 'As the code says', ...over })
      expect([res.isError, said(res)]).toEqual([undefined, expect.stringContaining(answer)])
      expect((await accept(res.structuredContent.suggestion.id)).status).toBe(200)
    }
    expect((await states(documentId)).map((s) => s[1])).toEqual(['read', 'concluded', 'without_evidence'])
    expect((await list_(documentId)).map((s) => [s.anchor, s.kind])).toEqual([['REQ-BIL-001', 'code'], ['REQ-BIL-002', 'conclusion']])
    // somebody finds the lines of the concluded one: it is read from now on
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody({ ...PAID, lineTo: 6 }, 'REQ-BIL-002'))).status).toBe(201)
    expect((await states(documentId)).map((s) => s[1])).toEqual(['read', 'read', 'without_evidence'])
  })

  test('an agent hears of a reworded rule that it has code, which lines and what it said then; a rule nobody named code for stays one without', async () => {
    const projectId = await aProject()
    const documentId = await threeRules(projectId)
    expect(await states(documentId)).toHaveLength(3)
    const NEW = 'Refunds over 700 need approval.'
    await change(documentId, LIMITS, NEW)
    expect((await states(documentId)).map((s) => s[1])).toEqual(['without_evidence', 'concluded', 'without_evidence'])
    const turn = await aTurn(projectId)
    const read = await tool(turn, 'read_spec_document', { document: documentId })
    const at = { repository: ALPHA, path: LIMIT.path, from: LIMIT.lineFrom, to: LIMIT.lineTo }
    const [reworded, , bare] = read.structuredContent.ruleCertainty.rules
    expect([reworded, bare]).toEqual([{ ref: 'REQ-BIL-001', state: 'without_evidence', earlier: { words: LIMITS, code: [at] } }, { ref: 'REQ-BIL-003', state: 'without_evidence' }])
    expect(said(read)).toContain('Without evidence, so nobody has said where it comes from: REQ-BIL-003.')
    expect(said(read)).toContain(`- REQ-BIL-001: ${at.repository}: ${at.path}:${at.from}-${at.to}, read when the rule said "${LIMITS}"`)
    expect(said(read)).toContain('never call them rules without code')
    // the list of the rules that need test cases says the same of the same lines
    const cases = await tool(turn, 'list_test_cases', { project: projectId, feature: documentId })
    expect(cases.structuredContent.needed.list[0]).toMatchObject({ id: 'REQ-BIL-001', text: NEW, code: [at], codeOfEarlierWords: true })
    expect(said(cases)).toContain(`Reworded since its code was read, so read these lines before you say what the code does: ${at.repository}: ${at.path}:${at.from}-${at.to}`)

    // concluded for the new words, with the same lines still there: both are said
    const res = await tool(turn, 'suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: NEW }, text: 'Refunds over 600 need approval.', note: 'n', states: [{ rule: 'REQ-BIL-001', state: 'concluded', reason: WHY }] })
    expect((await accept(res.structuredContent.suggestion.id)).status).toBe(200)
    const concluded = await tool(turn, 'read_spec_document', { document: documentId })
    expect(concluded.structuredContent.ruleCertainty.rules[0]).toMatchObject({ ref: 'REQ-BIL-001', state: 'concluded', reason: WHY, earlier: { words: LIMITS, code: [at] } })

    // who has the document only, and no role on its project, gets neither the note nor the document from a tool
    expect((await w.call(P.owner, 'PUT', `${org()}/documents/${documentId}/shares/${P.guest.userId}`, { role: 'viewer' })).status).toBeLessThan(300)
    const theirs = await issueTestGrant({ db: w.t.db, userId: P.guest.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })
    const guest = await tool({ ...turn, token: theirs.accessToken }, 'read_spec_document', { document: documentId })
    expect(refusal(guest).code).toBe('not_found')
    expect(JSON.stringify(guest)).not.toContain(LIMIT.path)
    // with lines of code off, that there are some, and not which
    const without = (await tool(turn, 'read_spec_document', { document: documentId }, off)).structuredContent.ruleCertainty.rules[0]
    expect(without.earlier).toEqual({ words: LIMITS, code: [] })

    // read again for the words of now: nothing is left to say
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).status).toBe(201)
    const again = await tool(turn, 'read_spec_document', { document: documentId })
    expect(again.structuredContent.ruleCertainty.rules.map((r: { ref: string }) => r.ref)).toEqual(['REQ-BIL-002', 'REQ-BIL-003'])
    const after = (await tool(turn, 'list_test_cases', { project: projectId, feature: documentId })).structuredContent.needed.list[0]
    expect([after.code, after.codeOfEarlierWords]).toEqual([[at], undefined])
  })

  test('lines nobody has compared yet read nothing, and lines a push changed leave the rule read, with a mark', async () => {
    const documentId = await aFeature(await aProject(), THREE)
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 503, body: { message: 'Unavailable' } })
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).status).toBe(201)
    expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'without_evidence', evidence: { pieces: 1, unchecked: 1 } })
    const set = (state: string) => w.t.admin`update requirement_source_code x set state = ${state}, checked_at = now(), commit_sha = ${head}, changed_at = ${state === 'gone' ? new Date() : null} from requirement_sources s where s.id = x.source_id and s.document_id = ${documentId}`
    await set('checked')
    expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'read', evidence: { changed: 0 } })
    await set('gone')
    expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'read', evidence: { pieces: 1, changed: 1 } })
  })

  test.each([['had been read before', true], ['had never been read', false]])('evidence from before the words were kept with it is of the words the rule has when it is read first (the rules %s)', async (_, seen) => {
    const documentId = await aFeature(await aProject(), THREE)
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).status).toBe(201)
    if (seen) await rules(documentId)
    await w.t.admin`update requirement_sources set wording_key = null where document_id = ${documentId}`
    await w.t.admin`update feature_rules set text_key = null where document_id = ${documentId}`
    expect((await rule(documentId, 'REQ-BIL-001')).certainty!.state).toBe('read')
    await change(documentId, LIMITS, 'Refunds over 9 need approval.')
    expect((await rule(documentId, 'REQ-BIL-001')).certainty).toMatchObject({ state: 'without_evidence', evidence: { earlierWording: 1 } })
  })

  const COUPONS = { path: 'src/billing/coupons.test.ts', lineFrom: 3, lineTo: 4, quote: "it('takes at most three coupons', () => {\nexpect(() => redeem(['A', 'B', 'C', 'D'])).toThrow('too many coupons')", routine: undefined, part: 'the test' }
  const A_YEAR = { path: COUPONS.path, lineFrom: 8, lineTo: 8, quote: "expect(lastDay('2026-01-01')).toBe('2026-12-31')", routine: undefined, part: 'the test' }

  test('DBR-7: a limit that only a test checks: its lines make the rule read, and people and agents are told that no line of the code is named', async () => {
    const projectId = await aProject()
    const turn = await aTurn(projectId)
    const markdown = '## Requirements\n\n- REQ-BIL-001: An order takes at most three coupons.\n- REQ-BIL-002: Refunds over 500 need approval.\n- REQ-BIL-003: A coupon lasts a year.\n'
    const asked = (evidenceOf: unknown[]) => tool(turn, 'propose_document', { type: 'feature', title: 'Billing', summary: 'From the code and its tests', markdown, evidence: evidenceOf })
    const named = (rule: string, code: Record<string, unknown>) => ({ rule, path: code.path, lineFrom: code.lineFrom, lineTo: code.lineTo, quote: code.quote, part: code.part })
    // the third rule rests on a test that is switched off: said with the line that does it, and nothing is written
    const wrong = refusal(await asked([named('REQ-BIL-001', COUPONS), named('REQ-BIL-003', A_YEAR)]))
    expect(wrong.message).toContain('evidence[1] (REQ-BIL-003, src/billing/coupons.test.ts:8): This test is switched off (line 7), so it proves nothing. Leave it out, and name it in your answer among the tests that are switched off.')
    expect(wrong.details).toEqual({ evidence: [{ index: 1, problem: 'test_off', places: [{ from: 7, to: 7 }] }] })
    expect(await proposalsOf(turn)).toEqual([])

    const right = await asked([named('REQ-BIL-001', COUPONS), named('REQ-BIL-002', LIMIT), named('REQ-BIL-002', COUPONS)])
    expect(right.isError).toBeUndefined()
    const { documentId, suggestionIds } = await create(turn, 'p1')
    for (const id of suggestionIds) expect((await accept(id)).status).toBe(200)
    expect((await list(P.viewer, documentId, '?state=active')).map((s) => [s.anchor, s.code?.path, s.code?.test])).toEqual([
      ['REQ-BIL-001', COUPONS.path, 'on'],
      ['REQ-BIL-002', LIMIT.path, undefined],
      ['REQ-BIL-002', COUPONS.path, 'on'],
    ])
    const evidenceOfRules = (await rules(documentId)).items.map((r) => [r.ref, r.certainty!.state, r.certainty!.evidence.pieces, r.certainty!.evidence.tests, r.certainty!.evidence.testsOff])
    expect(evidenceOfRules).toEqual([['REQ-BIL-001', 'read', 1, 1, 0], ['REQ-BIL-002', 'read', 2, 1, 0], ['REQ-BIL-003', 'without_evidence', 0, 0, 0]])

    const read = await tool(await aTurn(projectId), 'read_spec_document', { document: documentId })
    expect(read.structuredContent.ruleCertainty).toMatchObject({ counts: { read: 2, withoutEvidence: 1 }, testsOnly: ['REQ-BIL-001'] })
    expect(said(read)).toContain('Read in a test alone, no line of the code it checks is named: REQ-BIL-001. Read the code before you build on one.')
  })

  test('DBR-7: a rule with new words rests on a test alone when the lines of the code were named for the old ones', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, FEATURE('REQ-BIL-001: Refunds over 500 need approval.'))
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody())).status).toBe(201)
    const of = async () => (await rules(documentId)).items.map((r) => [r.certainty!.state, r.certainty!.evidence.pieces, r.certainty!.evidence.tests, r.certainty!.evidence.earlierWording, r.certainty!.evidence.onlyTests])
    expect(await of()).toEqual([['read', 1, 0, 0, false]])
    await write(documentId, FEATURE('REQ-BIL-001: An order takes at most three coupons.'))
    expect(await of()).toEqual([['without_evidence', 1, 0, 1, false]])
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody(COUPONS))).status).toBe(201)
    expect(await of()).toEqual([['read', 2, 1, 1, true]])
    const read = await tool(await aTurn(projectId), 'read_spec_document', { document: documentId })
    expect(read.structuredContent.ruleCertainty).toMatchObject({ testsOnly: ['REQ-BIL-001'] })
    // and once the code is named for these words too, it does not
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody({ ...LIMIT, lineTo: 4, quote: undefined }))).status).toBe(201)
    expect(await of()).toEqual([['read', 3, 1, 1, false]])
  })

  test('DBR-7: a person who names a test that is switched off is told so; with specs.test_evidence off lines of a test are like any others', async () => {
    const documentId = await aFeature(await aProject(), FEATURE('REQ-BIL-001: An order takes at most three coupons.', 'REQ-BIL-002: A coupon lasts a year.'))
    const made = await w.call(P.editor, 'POST', sources(documentId), codeBody(COUPONS))
    expect([made.status, made.body.code?.test]).toEqual([201, 'on'])
    expect((await w.call(P.editor, 'POST', sources(documentId), codeBody(A_YEAR, 'REQ-BIL-002'))).body.error).toMatchObject({ code: 'source_refused', details: { problem: 'test_off', places: [{ from: 7, to: 7 }] } })
    expect((await rules(documentId)).items.map((r) => r.certainty!.state)).toEqual(['read', 'without_evidence'])

    const unmarked = await testsUnmarked.call(P.editor, 'POST', sources(documentId), codeBody(A_YEAR, 'REQ-BIL-002'))
    expect([unmarked.status, unmarked.body.code?.test]).toEqual([201, undefined])
    expect((await rules(documentId)).items.map((r) => [r.certainty!.state, r.certainty!.evidence.tests])).toEqual([['read', 1], ['read', 0]])
  })

  test('DBR-7: a test that contradicts a rule is a side of its open point: its lines, compared with the file, with a link; wrong lines, a test that is switched off and a silent host write nothing', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, FEATURE('REQ-BIL-001: An order takes any number of coupons.'))
    const turn = await aTurn(projectId)
    const points = async () => OpenPointList.parse((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/open-points?state=proposed`)).body).items
    const at = `${COUPONS.path}:${COUPONS.lineFrom}-${COUPONS.lineTo}`
    const ask = (side: Record<string, unknown>, over: Record<string, unknown> = {}, via?: Pick<WorldApp, 'fetch'>) =>
      tool(turn, 'propose_open_point', { kind: 'behaviour', title: 'How many coupons does an order take?', rule: { documentId, rule: 'REQ-BIL-001' }, sides: [{ quote: COUPONS.quote, test: at, ...side }], ...over }, via)
    const refusedWith = async (side: Record<string, unknown>) => {
      const res = await ask(side)
      expect(res.isError).toBe(true)
      expect(await points()).toEqual([])
      return said(res)
    }
    expect(await refusedWith({ test: `${COUPONS.path}:1-2` })).toContain('sides[0] (“it(\'takes at most three coupons\', () => { expect(() => rede…”): These lines hold other code: the words are at line 3-4.')
    expect(await refusedWith({ quote: 'expect(redeem([])).toBe(1)' })).toMatch(/source_refused|Nothing was written: a side was refused/)
    expect(await refusedWith({ test: 'src/billing/none.test.ts:1' })).toContain('Nothing was written')
    expect(await refusedWith({ test: `${A_YEAR.path}:8`, quote: A_YEAR.quote })).toContain('This test is switched off (line 7)')
    expect(await refusedWith({ test: `octo-org/other//${at}` })).toContain('Nothing was written')
    // no lines, two sources at once, and another kind of point
    expect(await refusedWith({ test: COUPONS.path })).toContain('src/pay.test.ts:12-14')
    expect(await refusedWith({ documentId })).toMatch(/fileId|documentId/)
    const contradiction = await ask({}, { kind: 'contradiction', rule: undefined, sides: [{ quote: COUPONS.quote, test: at }, { documentId, quote: 'An order takes any number of coupons.' }] })
    expect([contradiction.isError, (await points()).length]).toEqual([true, 0])
    // the host says nothing: lines that nobody compared are no side
    gh.fault({ path: /\/repos\/octo-org\/alpha\//, status: 503, body: { message: 'Unavailable' } })
    const silent = await ask({})
    gh.clearFaults()
    expect([silent.isError, said(silent)]).toEqual([true, expect.stringContaining('the host of the repository did not answer')])
    expect(await points()).toEqual([])

    const made = await ask({ test: `${ALPHA}//${at}` })
    expect([made.isError, made.structuredContent]).toMatchObject([undefined, { result: 'proposed' }])
    const [point] = await points()
    expect(point).toMatchObject({ kind: 'behaviour', state: 'proposed', rule: { ref: 'REQ-BIL-001' } })
    expect(point!.sides).toMatchObject([{ kind: 'code', readable: true, name: at, says: expect.stringContaining('takes at most three coupons'), url: expect.stringMatching(/\/blob\/[0-9a-f]{40}\/src\/billing\/coupons\.test\.ts#L3-L4$/) }])
    // the same rule again is the same point; and the agent reads the side as a person does
    expect((await ask({})).structuredContent).toMatchObject({ result: 'exists' })
    const listed = await tool(turn, 'list_open_points', { project: projectId, state: 'proposed', kind: 'behaviour' })
    expect(listed.structuredContent.points[0].sides).toMatchObject([{ kind: 'code', source: at, url: point!.sides[0]!.url }])
  })

  test('two people confirm one rule at once: one confirmation, one event', async () => {
    const documentId = await aFeature(await aProject(), THREE)
    const [one] = (await rules(documentId)).items
    const all = await Promise.all([P.editor, P.owner, P.admin, P.editor].map((who) => confirm(documentId, one!, who)))
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200])
    expect(new Set(all.map((r) => r.body.certainty.confirmation.by)).size).toBe(1)
    expect((await w.t.admin`select 1 from audit_events where target_id = ${one!.id} and action = 'specs.rule.confirmed'`).length).toBe(1)
  })

  test('the kill switch off: nobody confirms, no states anywhere, and what an agent concluded is left out with a word', async () => {
    const projectId = await aProject()
    const documentId = await threeRules(projectId)
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.rule_certainty', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    const without = w.app({ deps: { flags } })
    const [one] = (await rules(documentId)).items
    for (const [method, body] of [['PUT', { text: one!.text }], ['DELETE', undefined]] as const) {
      expect((await without.call(P.editor, method, `${rulesPath(documentId)}/${one!.id}/confirmation`, body)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.rule_certainty' } })
    }
    const seen = FeatureRuleList.parse((await without.call(P.viewer, 'GET', rulesPath(documentId))).body)
    expect([seen.certainty, seen.items.map((r) => r.certainty)]).toEqual([null, [null, null, null]])
    expect((await without.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/home`)).body.rules).toBeNull()
    const turn = await aTurn(projectId)
    expect((await tool(turn, 'read_spec_document', { document: documentId }, without)).structuredContent.ruleCertainty).toBeUndefined()
    const res = await tool(turn, 'suggest_spec_change', { document: documentId, kind: 'replace', quote: { exact: 'because of the bank.' }, text: 'because of the law.', note: 'n', states: [{ rule: 'REQ-BIL-003', state: 'concluded', reason: WHY }] }, without)
    expect(said(res)).toContain('The states of its rules were not kept: they are turned off for now.')
    expect((await list(P.viewer, documentId, '?state=proposed')).length).toBe(0)
  })

  test('a team that writes its features by hand sees no numbers', async () => {
    const projectId = await aProject()
    const documentId = await aFeature(projectId, FEATURE('A rule without an id.', 'Another.'))
    expect((await rules(documentId)).certainty).toEqual({ read: 0, concluded: 0, observed: 0, confirmed: 0, withoutEvidence: 2 })
    expect((await w.call(P.viewer, 'GET', `${org()}/spec-projects/${projectId}/home`)).body.rules).toBeNull()
    const turn = await aTurn(projectId)
    expect((await tool(turn, 'read_spec_document', { document: documentId })).structuredContent.ruleCertainty).toBeUndefined()
    // and may still confirm a rule that has no id
    const [one] = (await rules(documentId)).items
    expect((await confirm(documentId, one!)).status).toBe(200)
    expect(said(await tool(turn, 'read_spec_document', { document: documentId }))).toContain('Confirmed by a person: "A rule without an id.".')
  })
})
