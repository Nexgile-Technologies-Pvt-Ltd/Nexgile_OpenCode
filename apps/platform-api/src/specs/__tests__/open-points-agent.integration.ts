/**
 * REG-1 on PostgreSQL, through the Specs MCP server (HTTP, the MCP client): `list_open_points` answers what is not
 * settled in a project with what each side says as the person may read it, one point with its history, and nothing while
 * the kill switch `specs.open_points` is off. `propose_open_point` (REG-1.2) writes a proposal with checked words, names
 * each side that is refused, answers the point there is about the same passages whatever became of it, and no tool
 * assigns, decides or dismisses. Run by `bun run test:platform`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { OPEN_POINT_LIMITS, OpenPointDetail, type OpenPoint } from '@nexgile/platform-client'
import { addKnowledgeFile } from '../../../test/helpers/knowledge-file.ts'
import { addMember, BASE, orgsWorld, type OrgsWorld, type Person, twoOrgs, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { WebSocketRouteRegistry } from '../../server.ts'
import { startCollab, type CollabService } from '../collab/index.ts'
import { createProjectDoc } from '../project-docs.ts'
import { wordingKey } from '../rule-certainty.ts'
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
async function withTurn<T>(who: { userId: string }, fn: (client: Client, chat: { chatId: string; messageId: string }) => Promise<T>, scopes: string[] = ['specs:read', 'specs:write']): Promise<T> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes, ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    return await fn(client, { chatId, messageId })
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
    plain = await add(editor, { title: 'Which currency?', note: 'Anna: euro\n\nBen: francs\n', sides: [statement('Prices are in euro'), statement('Prices are in francs')] })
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
      // what each person said still ends where it ends
      expect(textOf(res)).toContain('  - Note: Anna: euro / Ben: francs\n')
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

  test('QAL-2: of a rule whose lines of code were changed the agent hears that nobody compared the two; of another one nothing of it', async () => {
    const { editor, viewer } = c.members.A
    const RULE = 'A refund is paid within 5 days.'
    const documentId = await w.t.db.withOrg(A, async (tx) => (await createProjectDoc(tx, sctx, { userId: editor.userId, source: 'person' }, projectId, { kind: 'feature', name: 'refund-rules', title: 'Refund rules', markdown: `# Refund rules\n\n## Requirements\n\n- REQ-RFD-001: ${RULE}\n` })).id, { userId: editor.userId })
    const [rule] = (await w.call(viewer, 'GET', `/api/v1/orgs/${A}/documents/${documentId}/rules`)).body.items as Array<{ id: string }>
    const source = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      values (${source}, ${A}, ${projectId}, ${documentId}, 'REQ-RFD-001', ${RULE}, 'code', ${wordingKey(RULE)}, 'agent', ${at}, ${at})`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at)
      values (${source}, ${A}, ${projectId}, 'octo/shop', 'src/refund.ts', 3, 3, ${'a'.repeat(40)}, 'const DAYS = 5', 'checked', ${at})`
    const point = await add(editor, { kind: 'behaviour', title: 'How fast?', ruleId: rule!.id, sides: [statement('Within 2 days, says the law')] })
    const read = () => withTurn(viewer, (client) => call(client, 'list_open_points', { project: 'OPA', point: point.key }), ['specs:read'])
    const before = await read()
    expect(codeOf(before)).toBeNull()
    expect(before.structuredContent.points[0].rule).toMatchObject({ id: 'REQ-RFD-001', text: RULE, inText: true, codeToday: [] })
    await w.t.admin`update requirement_source_code set state = 'changed', now_path = path, now_line_from = 4, now_line_to = 4, now_commit_sha = ${'b'.repeat(40)}, now_lines = 'const DAYS = 9', changed_at = '2026-12-20T10:00:00Z' where source_id = ${source}`
    const after = await read()
    const said = 'Its lines of code were changed on 2026-12-20, and nobody has compared them with this text since.'
    expect(after.structuredContent.points[0].rule.codeToday).toEqual([said])
    expect(textOf(after)).toContain(`${RULE} (octo/shop src/refund.ts:4-4)\n    - ${said}\n`)
  })

  test('pages of 20', async () => {
    const { owner } = c.members.A
    const project = await w.t.db.withOrg(A, (tx) => createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: 'Many', key: 'OPM', description: '', visibility: 'private' }), { userId: owner.userId })
    await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) select gen_random_uuid(), ${A}, ${project.id}, g, 'contradiction', 'open', 'Point ' || g, 'person' from generate_series(1, 23) g`
    await withTurn(owner, async (client) => {
      const answer = await call(client, 'list_open_points', { project: 'OPM' })
      const first = answer.structuredContent
      expect([first.points.length, first.total, first.points[0].key]).toEqual([20, 23, 'OP-23'])
      // the agent of the product reads the text alone: the cursor stands there too (#1751)
      const [, cursor] = /3 more in all: call again with cursor (\S+)\.$/.exec(textOf(answer)) ?? []
      expect(cursor).toBe(first.nextCursor)
      const next = (await call(client, 'list_open_points', { project: 'OPM', cursor })).structuredContent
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

describe('propose_open_point', () => {
  let files = 0
  /** A knowledge file with one passage of its own, and the side that quotes it. */
  async function passage(text: string, project: string | null = projectId): Promise<{ fileId: string; quote: string }> {
    const fileId = await addKnowledgeFile(w.t.admin, { orgId: A, projectId: project, name: `Passage ${++files}.md`, createdBy: c.members.A.owner.userId, chunks: [{ path: ['Limits'], text: `${text}. ${SECRET.operations}.` }] })
    return { fileId, quote: text }
  }
  let questions = 0
  /** Two files that disagree about a thing no other test asks. */
  const pair = async () => [await passage(`Thing ${++questions} takes 14 days`), await passage(`Thing ${questions} takes 30 days`)]
  const read = async (key: string): Promise<OpenPointDetail> => {
    const res = await w.call(c.members.A.editor, 'GET', `${base()}/${key.slice(3)}`)
    expect(res.status).toBe(200)
    return OpenPointDetail.parse(res.body)
  }
  const decide = async (key: string, body: Record<string, unknown>) => {
    const res = await w.call(c.members.A.editor, 'POST', `${base()}/${key.slice(3)}/decisions`, { updatedAt: (await read(key)).point.updatedAt, ...body })
    expect([res.status, res.body?.error ?? null]).toEqual([200, null])
  }
  const propose = (client: Client, args: Record<string, unknown>) => call(client, 'propose_open_point', { title: SECRET.title, ...args })
  const count = async () => Number(((await w.t.admin`select count(*) as n from open_points where project_id = ${projectId}`) as Array<{ n: string }>)[0]!.n)

  test("a Commenter's agent proposes: it waits as proposed under its number, with both passages, what it concerns and the chat it is from", async () => {
    const { commenter } = await people()
    const sides = await pair()
    await withTurn(commenter, async (client, chat) => {
      const res = await propose(client, { note: 'The payment job depends on it.', sides: [{ ...sides[0]!, section: 'Limits', date: '2026-03-01' }, sides[1]!], concerns: [{ spec: 'refunds' }, { documentId: spec.documentId, place: '1.1' }] })
      expect(codeOf(res)).toBeNull()
      const { result, key, state, url } = res.structuredContent
      expect([result, state]).toEqual(['proposed', 'proposed'])
      expect(url).toEndWith(`/o/${c.orgA.slug}/specs/OPA/open-points/${key}`)
      expect(textOf(res)).toContain(`[open: what has to be decided, ${key}]`)
      const { point, history } = await read(key)
      expect(point).toMatchObject({ state: 'proposed', title: SECRET.title, note: 'The payment job depends on it.', ownerId: null, dueOn: null, decision: null, source: 'agent', createdBy: commenter.userId })
      expect(point.sides.map((s) => [s.kind, s.says, s.date === '2026-03-01'])).toEqual([['knowledge', sides[0]!.quote, true], ['knowledge', sides[1]!.quote, false]])
      expect(point.links.map((l) => [l.kind, l.anchor ?? null])).toEqual([['spec', null], ['place', '1.1']])
      expect(history.map((h) => h.event)).toEqual(['created'])
      const [row] = (await w.t.admin`select source_ref from open_points where id = ${point.id}`) as Array<{ source_ref: unknown }>
      expect(row!.source_ref).toEqual({ agentChatId: chat.chatId, agentChatMessageId: chat.messageId })
      // nobody is told of a proposal, and the list of open ones does not have it
      expect((await call(client, 'list_open_points', { project: 'OPA', state: 'open' })).structuredContent.points.map((p: { key: string }) => p.key)).not.toContain(key)
      expect((await call(client, 'list_open_points', { project: 'OPA', state: 'proposed' })).structuredContent.points.map((p: { key: string }) => p.key)).toContain(key)
    })
  })

  test('a quote that is not in its file is refused by name with the side it is on, and nothing is written', async () => {
    const [a, b] = await pair()
    const theirs = await passage('Thing of others takes 60 days', await otherProject())
    const before = await count()
    await withTurn(c.members.A.editor, async (client) => {
      const words = await propose(client, { sides: [a, { ...b, quote: 'Thing takes 45 days, as nobody wrote' }, theirs] })
      expect([codeOf(words), words.structuredContent.details.sides]).toEqual(['source_refused', [{ index: 1, problem: 'quote_not_found' }, { index: 2, problem: 'not_found' }]])
      expect(textOf(words)).toContain('sides[1] (“Thing takes 45 days, as nobody wrote”)')
      expect(textOf(words)).not.toContain('sides[0]')
      expect(codeOf(await propose(client, { sides: [a, a] }))).toBe('source_refused')
      for (const bad of [{ sides: [a] }, { sides: [a, { ...b, fileId: 'the-handbook' }] }, { sides: [a, { quote: 'no file' }] }, { sides: [a, { ...b, documentId: spec.documentId }] }, { title: ' ', sides: [a, b] }, { sides: [a, b], state: 'decided' }, { sides: [a, b], ownerId: c.members.A.editor.userId }, { sides: [{ ...a, date: 'soon' }, b] }]) {
        expect([bad, codeOf(await propose(client, bad))]).toEqual([bad, 'invalid_input'])
      }
      expect(codeOf(await propose(client, { sides: [a, b], concerns: [{ spec: 'nothing-like-it' }] }))).toBe('not_found')
      expect(codeOf(await propose(client, { sides: [a, b], concerns: [{ documentId: Bun.randomUUIDv7() }] }))).toBe('not_found')
      expect(codeOf(await propose(client, { sides: [a, b], concerns: [{ documentId: spec.documentId, place: '9.9' }] }))).toBe('source_refused')
    })
    expect(await count()).toBe(before)
  })

  test('a document of the project and a file of the chat are sides too; the file of another person\'s chat is none', async () => {
    const a = await passage(`Thing ${++questions} takes 14 days`)
    const criterion = 'WHEN a refund is accepted THE SYSTEM SHALL pay it.'
    const attach = async (chatId: string, userId: string) => {
      const id = Bun.randomUUIDv7()
      await w.t.admin`insert into spec_agent_chat_attachments (id, org_id, chat_id, user_id, name, content_type, size_bytes, sha256, status, text) values (${id}, ${A}, ${chatId}, ${userId}, 'Mail.txt', 'text/plain', 10, ${'0'.repeat(64)}, 'ready', ${`# Mail\n\nThe thing of mail ${id} takes 7 days.\n`})`
      return { fileId: id, quote: `The thing of mail ${id} takes 7 days.` }
    }
    let foreign: { fileId: string; quote: string } | null = null
    await withTurn(c.members.A.owner, async (_, chat) => {
      foreign = await attach(chat.chatId, c.members.A.owner.userId)
    })
    await withTurn(c.members.A.editor, async (client, chat) => {
      const mine = await attach(chat.chatId, c.members.A.editor.userId)
      const res = await propose(client, { sides: [a, { documentId: spec.documentId, quote: criterion }, mine] })
      expect(codeOf(res)).toBeNull()
      expect((await read(res.structuredContent.key)).point.sides.map((s) => [s.kind, s.name])).toEqual([['knowledge', `Passage ${files}.md`], ['document', 'Requirements'], ['attachment', 'Mail.txt']])
      const refused = await propose(client, { sides: [mine, foreign] })
      expect([codeOf(refused), refused.structuredContent.details.sides]).toEqual(['source_refused', [{ index: 1, problem: 'not_found' }]])
    })
  })

  test('the same passages once, whatever became of the point; one that a person dismissed is proposed again only once a passage changed', async () => {
    const [a, b] = await pair()
    await withTurn(c.members.A.editor, async (client) => {
      const again = async () => {
        const res = await propose(client, { title: 'Asked in other words?', sides: [b, a] })
        expect(codeOf(res)).toBeNull()
        return [res.structuredContent.result, res.structuredContent.key, res.structuredContent.state, textOf(res)] as const
      }
      const first = (await propose(client, { sides: [a, b] })).structuredContent
      const [, key] = await again()
      expect(key).toBe(first.key)
      expect((await again()).slice(0, 3)).toEqual(['exists', first.key, 'proposed'])
      await decide(first.key, { outcome: 'accepted' })
      expect((await again()).slice(0, 3)).toEqual(['exists', first.key, 'open'])
      await decide(first.key, { outcome: 'decided', decision: '14 days', reason: 'The policy is newer' })
      expect((await again())[3]).toContain('read the decision with list_open_points')
      await decide(first.key, { outcome: 'reopened', reason: 'The policy was withdrawn' })
      await decide(first.key, { outcome: 'dismissed', reason: 'Two regions' })
      const dismissed = await again()
      expect(dismissed.slice(0, 3)).toEqual(['exists', first.key, 'dismissed'])
      expect(dismissed[3]).toContain('do not propose it again')
      // a new version that leaves the passage as it was changes nothing about it
      await w.t.admin`update knowledge_chunks set text = 'A new introduction. ' || text where file_id = ${b!.fileId}`
      expect((await again()).slice(0, 3)).toEqual(['exists', first.key, 'dismissed'])
      // the passage says something else now
      const now = b!.quote.replace('30 days', '45 days')
      await w.t.admin`update knowledge_chunks set text = replace(text, ${b!.quote}, ${now}) where file_id = ${b!.fileId}`
      expect(codeOf(await propose(client, { sides: [a, b] }))).toBe('source_refused')
      const anew = (await propose(client, { sides: [a, { ...b, quote: now }] })).structuredContent
      expect([anew.result, anew.state, anew.key === first.key]).toEqual(['proposed', 'proposed', false])
      // what it was before stays as it is
      expect((await read(first.key)).point.state).toBe('dismissed')
    })
  })

  test('a sentence that another point asks about, or decided about, is answered with that one, and is proposed with another: true when it is another question', async () => {
    const [handbook, first] = await pair()
    const [second, third] = [await passage(`Thing ${questions} takes 45 days`), await passage(`Thing ${questions} takes 60 days`)]
    await withTurn(c.members.A.editor, async (client) => {
      const { key } = (await propose(client, { sides: [handbook, first] })).structuredContent
      const before = await count()
      const waits = await propose(client, { sides: [handbook, second] })
      expect([codeOf(waits), waits.structuredContent.result, waits.structuredContent.key, waits.structuredContent.state]).toEqual([null, 'exists', key, 'proposed'])
      expect(textOf(waits)).toContain(`${key} asks about the same sentence of a source already, and nothing was added. Read it with list_open_points. It waits for a person, who can answer yours with it`)
      expect(textOf(waits)).toContain('call again with another: true')
      const { point } = await read(key)
      await decide(key, { outcome: 'decided', sideId: point.sides[1]!.id, decision: 'It takes 30 days', reason: 'The handbook is of 2009' })
      const decided = await propose(client, { sides: [handbook, second] })
      expect([decided.structuredContent.key, decided.structuredContent.state]).toEqual([key, 'decided'])
      expect(textOf(decided)).toContain('A person decided it: where that says which of the two holds, follow it.')
      // the agent reads there what was said, as the answer tells it to
      expect(textOf(await call(client, 'list_open_points', { project: 'OPA', point: key }))).toContain('Decided: It takes 30 days Because: The handbook is of 2009')
      expect(await count()).toBe(before)
      const other = await propose(client, { sides: [handbook, second], another: true })
      expect([codeOf(other), other.structuredContent.result, other.structuredContent.key === key]).toEqual([null, 'proposed', false])
      // the very same passages are the same point, whatever the agent says
      expect((await propose(client, { sides: [second, handbook], another: true })).structuredContent).toMatchObject({ result: 'exists', key: other.structuredContent.key })
      expect((await propose(client, { sides: [second, third] })).structuredContent).toMatchObject({ result: 'exists', key: other.structuredContent.key })
    })
  })

  test('two proposals of the same passages at once make one; a call sent again with its request id answers the first', async () => {
    const sides = await pair()
    const before = await count()
    await withTurn(c.members.A.editor, async (client) => {
      const both = await Promise.all([propose(client, { sides }), propose(client, { sides })])
      expect(both.map((r) => r.structuredContent.result).sort()).toEqual(['exists', 'proposed'])
      expect(new Set(both.map((r) => r.structuredContent.key)).size).toBe(1)
      const args = { sides: await pair(), requestId: 'one-and-the-same' }
      const first = await propose(client, args)
      const second = await propose(client, args)
      expect([first.structuredContent.result, second.structuredContent]).toEqual(['proposed', first.structuredContent])
      expect(codeOf(await propose(client, { ...args, title: 'Another question?' }))).toBe('request_id_reused')
    })
    expect(await count()).toBe(before + 2)
  })

  test('no tool assigns, decides or dismisses, and the token of an answer is refused by the routes that do', async () => {
    const { editor } = c.members.A
    const sides = await pair()
    await withTurn(editor, async (client, chat) => {
      const names = (await client.listTools()).tools.map((t) => t.name)
      expect(names.filter((n) => n.includes('open_point'))).toEqual(['list_open_points', 'propose_open_point'])
      const { key } = (await propose(client, { sides })).structuredContent
      const { point } = await read(key)
      const issued = await issueInternalAgentToken(w.t.db, { userId: editor.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: chat })
      tokens.push(issued.accessToken)
      const send = (method: string, path: string, body: unknown) =>
        app.fetch(`${BASE}${base()}/${point.number}${path}`, { method, headers: { Authorization: `Bearer ${issued.accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ updatedAt: point.updatedAt, ...(body as object) }) }).then((r) => r.status)
      expect([await send('POST', '/decisions', { outcome: 'accepted' }), await send('POST', '/decisions', { outcome: 'decided', decision: 'x', reason: 'y' }), await send('POST', '/decisions', { outcome: 'dismissed', reason: 'y' }), await send('PATCH', '', { ownerId: editor.userId })]).toEqual([401, 401, 401, 401])
      expect((await read(key)).point).toEqual(point)
    })
  })

  test("a Viewer's agent, a token that reads only and a client that is no answer add nothing", async () => {
    const sides = await pair()
    const before = await count()
    await withTurn(c.members.A.viewer, async (client) => expect(codeOf(await propose(client, { sides }))).toBe('forbidden'))
    await withTurn(c.members.A.editor, async (client) => {
      expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('propose_open_point')
      expect(codeOf(await propose(client, { sides }))).not.toBeNull()
    }, ['specs:read'])
    expect(await count()).toBe(before)
  })

  test('a secret in the title or the note is hidden, and a long one is cut to what a point holds', async () => {
    const key = `ghp_${'a1B2c3D4e5F6g7H8i9J0'.repeat(2).slice(0, 36)}`
    await withTurn(c.members.A.editor, async (client) => {
      const res = await propose(client, { title: `Does ${key} still work?`, note: `The token ${key}.`, sides: await pair() })
      const { point } = await read(res.structuredContent.key)
      expect([point.title.includes(key), point.note!.includes(key), point.title.startsWith('Does ')]).toEqual([false, false, true])
      const longest = '長'.repeat(OPEN_POINT_LIMITS.titleChars)
      expect((await read((await propose(client, { title: longest, sides: await pair() })).structuredContent.key)).point.title).toBe(longest)
      expect(codeOf(await propose(client, { title: `${longest}長`, sides: await pair() }))).toBe('invalid_input')
    })
  })

  test('at most 100 proposals wait: the next is refused until a person takes one up; a point that is there is still answered', async () => {
    const { owner } = c.members.A
    const sides = await pair()
    await withTurn(c.members.A.editor, async (client) => {
      const { key } = (await propose(client, { sides })).structuredContent
      const [{ n }] = (await w.t.admin`select count(*)::int as n from open_points where project_id = ${projectId} and state = 'proposed'`) as [{ n: number }]
      await w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, created_by) select gen_random_uuid(), ${A}, ${projectId}, 900 + g, 'contradiction', 'proposed', 'Waiting ' || g, 'agent', ${owner.userId} from generate_series(1, ${OPEN_POINT_LIMITS.proposedPerProject - n}) g`
      try {
        const res = await propose(client, { sides: await pair() })
        expect([codeOf(res), res.structuredContent.details]).toEqual(['limit_reached', { limit: 'open_points_proposed', max: 100 }])
        expect((await propose(client, { sides })).structuredContent).toMatchObject({ result: 'exists', key })
        await decide(key, { outcome: 'dismissed' })
        expect((await propose(client, { sides: await pair() })).structuredContent.result).toBe('proposed')
      } finally {
        await w.t.admin`delete from open_points where project_id = ${projectId} and number > 900 and title like 'Waiting %'`
      }
    })
  })

  test('switched off, the tool is not listed, a call says so, and nothing is written', async () => {
    const sides = await pair()
    const before = await count()
    flagRows.rows.set('specs.open_points', { enabled: false })
    await flags.refresh()
    try {
      await withTurn(c.members.A.editor, async (client) => {
        expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('propose_open_point')
        expect(codeOf(await propose(client, { sides }))).toBe('feature_disabled')
      })
    } finally {
      flagRows.rows.delete('specs.open_points')
      await flags.refresh()
    }
    expect(await count()).toBe(before)
  })

  describe('REG-4: an assumption', () => {
    const assume = (client: Client, args: Record<string, unknown>) => call(client, 'propose_open_point', { kind: 'assumption', ...args })

    test('it waits as proposed with what is assumed, how to check it and what changes; the same question is not asked twice', async () => {
      await withTurn(c.members.A.editor, async (client) => {
        const res = await assume(client, { title: 'How long may a buyer return a thing?', assumed: 'For 30 days', howToCheck: 'Ask sales', ifWrong: 'The date check changes', concerns: [{ documentId: spec.documentId, place: '1.1' }] })
        expect(codeOf(res)).toBeNull()
        const { result, key, state } = res.structuredContent
        expect([result, state]).toEqual(['proposed', 'proposed'])
        expect(textOf(res)).toContain(`(point: ${key})`)
        const { point } = await read(key)
        expect(point).toMatchObject({ kind: 'assumption', state: 'proposed', assumed: 'For 30 days', howToCheck: 'Ask sales', ifWrong: 'The date check changes', ownerId: null, sides: [], source: 'agent' })
        expect(point.links.map((l) => [l.kind, l.anchor ?? null])).toEqual([['place', '1.1']])
        const again = await assume(client, { title: 'how long may a buyer return a thing', assumed: 'For 60 days' })
        expect([again.structuredContent.result, again.structuredContent.key]).toEqual(['exists', key])
        expect(textOf(again)).toContain('asks the same question')
        expect((await read(key)).point.assumed).toBe('For 30 days')
        // a person dismissed it: it is not asked again
        await decide(key, { outcome: 'dismissed', reason: 'Nobody returns things' })
        const dismissed = await assume(client, { title: 'How long may a buyer return a thing?', assumed: 'For 30 days' })
        expect([dismissed.structuredContent.result, dismissed.structuredContent.state]).toEqual(['exists', 'dismissed'])
        expect(textOf(dismissed)).toContain('do not propose it again')
      })
    })

    test('it needs what is assumed and has no sides; a contradiction has no words of an assumption', async () => {
      const before = await count()
      await withTurn(c.members.A.editor, async (client) => {
        const title = 'What does a refund cost us?'
        for (const bad of [{ title }, { title, assumed: ' ' }, { title, assumed: '2 euro', sides: await pair() }, { title, assumed: '長'.repeat(OPEN_POINT_LIMITS.assumptionChars + 1) }, { kind: 'contradiction', title, assumed: '2 euro', sides: await pair() }, { kind: 'guess', title, assumed: '2 euro' }]) {
          expect([bad, codeOf(await assume(client, bad))]).toEqual([bad, 'invalid_input'])
        }
      })
      expect(await count()).toBe(before)
    })

    test('list_open_points gives one kind, with what holds once a person said that it was wrong', async () => {
      await withTurn(c.members.A.editor, async (client) => {
        const { key } = (await assume(client, { title: 'Who pays the shipping?', assumed: 'The buyer', ifWrong: 'The price changes' })).structuredContent
        const contradiction = (await propose(client, { sides: await pair() })).structuredContent.key
        const list = async (args: Record<string, unknown>) => (await call(client, 'list_open_points', { project: 'OPA', ...args })).structuredContent.points as Array<Record<string, unknown> & { key: string; kind: string }>
        const proposed = await list({ kind: 'assumption', state: 'proposed' })
        expect(proposed.map((p) => p.key)).toContain(key)
        expect(proposed.map((p) => p.key)).not.toContain(contradiction)
        expect(new Set(proposed.map((p) => p.kind))).toEqual(new Set(['assumption']))
        expect((await list({ kind: 'contradiction', state: 'proposed' })).map((p) => p.key)).not.toContain(key)
        await decide(key, { outcome: 'accepted' })
        await decide(key, { outcome: 'wrong', decision: 'We pay it', reason: 'The contract says so' })
        expect((await list({ kind: 'assumption', state: 'wrong' })).map((p) => p.key)).toEqual([key])
        const one = await call(client, 'list_open_points', { project: 'OPA', point: key })
        expect(one.structuredContent.points[0]).toMatchObject({ state: 'wrong', assumed: 'The buyer', ifWrong: 'The price changes', decision: { decision: 'We pay it', reason: 'The contract says so' } })
        expect(textOf(one)).toContain('We pay it')
      })
    })

    test('a suggestion names it as its source; one that is not there or was dismissed is refused by its place in the list', async () => {
      const { editor } = c.members.A
      await withTurn(editor, async (client) => {
        const { key } = (await assume(client, { title: 'How fast is a refund paid?', assumed: 'Within 14 days' })).structuredContent
        const other = (await assume(client, { title: 'Who is told of a refund?', assumed: 'The buyer' })).structuredContent.key
        await decide(other, { outcome: 'dismissed', reason: 'Nobody has to be told' })
        const suggest = (sources: unknown[]) =>
          call(client, 'suggest_spec_change', { document: spec.documentId, kind: 'replace', quote: { exact: 'WHEN a refund is accepted THE SYSTEM SHALL pay it.' }, text: 'WHEN a refund is accepted THE SYSTEM SHALL pay it within 14 days.', note: 'The time to pay it', sources })
        // a write waits for the project's writing rules: the answer names the skills to read first
        const rules = await suggest([{ anchor: '1.1', point: key }])
        for (const skill of (rules.structuredContent.details?.skills ?? []) as Array<{ name: string }>) expect(codeOf(await call(client, 'read_skill', { project: 'OPA', skill: skill.name }))).toBeNull()
        const refused = await suggest([{ anchor: '1.1', point: key }, { anchor: '1.1', point: 'OP-999' }, { anchor: '1.1', point: other }])
        expect(codeOf(refused)).toBe('source_refused')
        expect((refused.structuredContent.details.sources as Array<{ index: number }>).map((s) => s.index)).toEqual([1, 2])
        for (const bad of [{ anchor: '1.1', point: key, fileId: files, quote: 'both' }, { anchor: '1.1' }, { anchor: '1.1', point: 'assumption 3' }]) expect(codeOf(await suggest([bad]))).toBe('invalid_input')
        const taken = await suggest([{ anchor: '1.1', point: key }])
        expect(codeOf(taken)).toBeNull()
        const [row] = (await w.t.admin`select rs.kind, rs.anchor, rs.activated_at from requirement_sources rs join open_points p on p.id = rs.ref_id where p.project_id = ${projectId} and p.number = ${Number(key.slice(3))}`) as Array<{ kind: string; anchor: string; activated_at: Date | null }>
        expect(row).toMatchObject({ kind: 'open_point', anchor: '1.1', activated_at: null })
      })
    })
  })

  /** A person who may comment, and nothing more, on the project. */
  let guest: Person | null = null
  async function people(): Promise<{ commenter: Person }> {
    if (!guest) {
      guest = await w.signIn(`opa-commenter-${Date.now().toString(36)}@a.test`)
      await addMember(w, A, guest, 'editor')
      await asOwner((tx) => putMember(tx, sctx, { userId: c.members.A.owner.userId, source: 'person' }, projectId, guest!.userId, 'commenter'))
    }
    return { commenter: guest }
  }
  let elsewhere = ''
  async function otherProject(): Promise<string> {
    if (!elsewhere) elsewhere = await asOwner(async (tx) => (await createProject(tx, sctx, { userId: c.members.A.owner.userId, source: 'person' }, { name: 'Elsewhere', key: 'OPE', description: '', visibility: 'private' })).id)
    return elsewhere
  }
  const asOwner = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: c.members.A.owner.userId })
})
