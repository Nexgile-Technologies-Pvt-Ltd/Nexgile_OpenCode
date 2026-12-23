/**
 * REG-1 on PostgreSQL, through the Specs MCP server (HTTP, the MCP client): `list_open_points` answers what is not
 * settled in a project with what each side says as the person may read it, one point with its history, and nothing while
 * the kill switch `specs.open_points` is off; an agent has no tool that decides. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { OpenPointDetail, type OpenPoint } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { BASE, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(30_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
let collab: CollabService
const flagRows = staticFlagSource()
let A = ''
let projectId = ''
let sctx: SpecsContext
const tokens: string[] = []
const spec = { id: '', documentId: '' }
const files = {} as Record<'operations' | 'legal', string>

/** Texts that must never reach a log line. */
const SECRET = { title: 'How long may a refund take?', operations: 'Refunds are paid within 5 working days', legal: 'A refund must reach the buyer within 2 working days', comment: 'The bank confirmed it on the phone' }

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  c = await twoOrgs(w, 'opa')
  A = c.orgA.id
  app = w.app({ config: { port: 0, internalPort: 0 }, deps: { flags } })
  collab = await startCollab({
    db: w.t.db,
    config: { ...app.config.specsCollab, groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 20, materializeMaxMs: 100, versionsAutoIdleSeconds: 3600, versionsAutoMaxSeconds: 3600 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => w.clock.now,
    webSockets: new WebSocketRouteRegistry(),
    flags,
  })
  await ensureInternalAgentClient(w.t.db)
  const { owner, editor, viewer } = c.members.A
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  const actor = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Points', key: 'OPA', description: 'REG-1', visibility: 'private' })).id
      await putMember(tx, sctx, actor, projectId, editor.userId, 'editor')
      await putMember(tx, sctx, actor, projectId, viewer.userId, 'viewer')
      const made = await createSpec(tx, sctx, actor, projectId, { name: 'Refunds', type: 'feature', description: '', markdown: { requirements: '# Requirements: Refunds\n\n## Requirements\n\n### Requirement 1: Pay a refund\n\n#### Acceptance Criteria\n\n1. WHEN a refund is accepted THE SYSTEM SHALL pay it.\n' } })
      spec.id = made.spec.id
      spec.documentId = made.documents.find((d) => d.kind === 'requirements')!.id
    },
    { userId: owner.userId },
  )
  const file = (name: string, text: string) => addKnowledgeFile(w.t.admin, { orgId: A, projectId, name, createdBy: owner.userId, chunks: [{ path: ['Refunds'], text }], versions: [{ version: 1 }] })
  files.operations = await file('Operations.md', `${SECRET.operations}. The buyer gets an email.`)
  files.legal = await file('Legal.md', `${SECRET.legal}. Gifts go back to the giver.`)
}, 120_000)

afterAll(async () => {
  const logs = [...(app?.lines ?? []), ...(w?.lines ?? [])].join('\n')
  await collab?.close()
  await flags?.stop()
  await w?.close()
  for (const text of Object.values(SECRET)) expect(logs.includes(text)).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
}, 60_000)

/** A chat of `who` in the project with an answer streaming, called through a client with its token. */
async function withTurn<T>(who: { userId: string }, fn: (client: Client) => Promise<T>, scopes: string[] = ['specs:read', 'specs:write']): Promise<T> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes, ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const call = async (client: Client, name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const textOf = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')
const base = () => `/api/v1/orgs/${A}/spec-projects/${projectId}/open-points`
async function add(who: Person, body: Record<string, unknown>): Promise<OpenPoint> {
  const res = await w.call(who, 'POST', base(), body)
  expect([res.status, res.body?.error ?? null]).toEqual([201, null])
  return OpenPointDetail.parse(res.body).point
}
const statement = (text: string) => ({ target: { kind: 'statement', statement: text } })

describe('list_open_points', () => {
  let contradiction: OpenPoint
  let plain: OpenPoint
  beforeAll(async () => {
    const { editor, viewer } = c.members.A
    contradiction = await add(editor, {
      title: SECRET.title, ownerId: viewer.userId, dueOn: new Date(w.clock.now + 5 * 86_400_000).toISOString().slice(0, 10),
      sides: [{ target: { kind: 'knowledge', fileId: files.operations, quote: SECRET.operations } }, { target: { kind: 'knowledge', fileId: files.legal, quote: SECRET.legal } }],
      links: [{ documentId: spec.documentId, anchor: '1.1' }],
    })
    plain = await add(editor, { title: 'Which currency?', sides: [statement('Prices are in euro'), statement('Prices are in francs')] })
  })

  test("a Viewer's agent reads both sides with their files, the owner, the date and the place; the next due date comes first", async () => {
    await withTurn(c.members.A.viewer, async (client) => {
      const res = await call(client, 'list_open_points', { project: 'OPA' })
      expect(codeOf(res)).toBeNull()
      const { points, total, nextCursor, history } = res.structuredContent
      expect([points.map((p: { key: string }) => p.key), total, nextCursor, history]).toEqual([[contradiction.key, plain.key], 2, null, undefined])
      expect(points[0]).toMatchObject({ kind: 'contradiction', state: 'open', title: SECRET.title, owner: contradiction.ownerName, dueOn: contradiction.dueOn, decision: null })
      expect(points[0].url).toEndWith(`/o/${c.orgA.slug}/specs/OPA/open-points/${contradiction.key}`)
      expect(points[0].sides.map((s: { source: string; says: string; section: string; fileId: string }) => [s.source, s.says, s.section, s.fileId])).toEqual([['Operations.md', SECRET.operations, 'Refunds', files.operations], ['Legal.md', SECRET.legal, 'Refunds', files.legal]])
      expect(points[0].concerns).toEqual([{ title: 'Refunds', spec: 'refunds', documentId: spec.documentId, place: '1.1', url: expect.stringMatching(/\/specs\/OPA\/s\/refunds\/requirements$/) }])
      expect(textOf(res)).toContain(`Operations.md, Refunds`)
      expect(textOf(res)).toContain('Concerns: Refunds (1.1)')
    }, ['specs:read'])
  })

  test('only those of a spec or a document, by state, and one point with what was said about it', async () => {
    const { editor } = c.members.A
    expect((await w.call(editor, 'POST', `${base()}/${contradiction.number}/comments`, { body: SECRET.comment })).status).toBe(201)
    const other = await add(editor, { title: 'Who signs?', sides: [statement('The buyer signs'), statement('Nobody signs')] })
    const done = await w.call(editor, 'POST', `${base()}/${other.number}/decisions`, { outcome: 'decided', sideId: other.sides[1]!.id, decision: 'Nobody signs', reason: 'The law asks for no signature', updatedAt: other.updatedAt })
    expect(done.status).toBe(200)
    await withTurn(editor, async (client) => {
      const keys = async (args: Record<string, unknown>) => {
        const res = await call(client, 'list_open_points', { project: 'OPA', ...args })
        return codeOf(res) ?? res.structuredContent.points.map((p: { key: string }) => p.key)
      }
      expect(await keys({ spec: 'refunds' })).toEqual([contradiction.key])
      expect(await keys({ document: spec.documentId })).toEqual([contradiction.key])
      expect(await keys({ state: 'decided' })).toEqual([other.key])
      expect(await keys({ state: 'proposed' })).toEqual([])
      expect((await keys({ state: 'all' })).sort()).toEqual([contradiction.key, plain.key, other.key].sort())
      expect(await keys({ spec: 'nothing-like-it' })).toBe('not_found')
      expect(await keys({ point: 'OP-999' })).toBe('not_found')
      expect(await keys({ point: '12' })).toBe('invalid_input')
      expect(await keys({ cursor: 'nonsense' })).toBe('invalid_input')
      const one = await call(client, 'list_open_points', { project: 'OPA', point: contradiction.key })
      expect(one.structuredContent.history.map((h: { event: string; body: string | null }) => [h.event, h.body])).toEqual([['created', null], ['assigned', null], ['due', null], ['comment', SECRET.comment]])
      expect(textOf(one)).toContain(SECRET.comment)
      const closed = await call(client, 'list_open_points', { project: 'OPA', point: other.key })
      expect(closed.structuredContent.points[0].decision).toMatchObject({ decision: 'Nobody signs', reason: 'The law asks for no signature', by: done.body.point.decision.byName })
      expect(textOf(closed)).toContain('Decided: Nobody signs Because: The law asks for no signature')
    })
  })

  test('pages of 20', async () => {
    const { owner } = c.members.A
    const project = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: 'Many', key: 'OPM', description: '', visibility: 'private' }), { userId: owner.userId })
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) select gen_random_uuid(), ${A}, ${project.id}, g, 'contradiction', 'open', 'Point ' || g, 'person' from generate_series(1, 23) g`
    await withTurn(owner, async (client) => {
      const first = (await call(client, 'list_open_points', { project: 'OPM' })).structuredContent
      expect([first.points.length, first.total, first.points[0].key]).toEqual([20, 23, 'OP-23'])
      const next = (await call(client, 'list_open_points', { project: 'OPM', cursor: first.nextCursor })).structuredContent
      expect([next.points.map((p: { key: string }) => p.key), next.nextCursor]).toEqual([['OP-3', 'OP-2', 'OP-1'], null])
    })
  })

  test('someone of another organisation finds no such project; switched off, the tool is not listed and says so', async () => {
    const outsider = c.members.B.owner
    const theirs = await w.t.db.withOrg(c.orgB.id, (tx) => createProject(tx, sctx, { userId: outsider.userId, source: 'person' }, { name: 'Theirs', key: 'OPB', description: '', visibility: 'private' }), { userId: outsider.userId })
    const issued = await issueInternalAgentToken(w.t.db, { userId: outsider.userId, orgId: c.orgB.id, projectId: theirs.id, scopes: ['specs:read'], ttlSeconds: 900, now: new Date(w.clock.now) })
    tokens.push(issued.accessToken)
    const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
    expect(codeOf(await call(client, 'list_open_points', { project: 'OPA' }))).toBe('not_found')
    await client.close()
    const listed = (viewer: Client) => viewer.listTools().then((l) => l.tools.map((t) => t.name).includes('list_open_points'))
    expect(await withTurn(c.members.A.viewer, listed)).toBe(true)
    flagRows.rows.set('specs.open_points', { enabled: false })
    await flags.refresh()
    try {
      await withTurn(c.members.A.viewer, async (viewer) => {
        expect(await listed(viewer)).toBe(false)
        expect(codeOf(await call(viewer, 'list_open_points', { project: 'OPA' }))).toBe('feature_disabled')
      })
    } finally {
      flagRows.rows.delete('specs.open_points')
      await flags.refresh()
    }
  })
})
