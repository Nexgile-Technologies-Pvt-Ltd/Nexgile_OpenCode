/**
 * DSI-1 on PostgreSQL: the chat agent proposes an API contract (`propose_contract`, over the Specs MCP server with a
 * turn's real token) and the person adds it with Create.
 *
 * - A contract drafted from six requirements: every route names the criteria it is for, the proposal shows them, nothing
 *   is added before Create, and Create adds the text the agent proposed as the person, once.
 * - An API file of a connected repository: the first call answers its routes and proposes nothing, the second proposes
 *   it with the requirements of each route, and Create writes them into the file and links the contract to it.
 * - Refused, each with what to do instead: a file with errors (at their lines), a route without a criterion or with one
 *   the spec does not have, no route, a credential, a name that is taken or not allowed, both or neither source, a file
 *   or repository that is not there, a person who may not edit, an approved Design phase, another project's spec, the
 *   eleventh contract, and all of it while the kill switch is off.
 * - The reads of the server name a spec's contracts (list_spec_documents, get_work_item) and read them as text.
 *
 * Nothing of a contract reaches a log line. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { addMember, BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { applyServerChange } from '../../collab/index.ts'
import { createProject, createSpec, putMember } from '../../store.ts'
import { closeSpecsContracts } from '../runner.ts'
import { largeContract } from '../../../../../../packages/spec-model/src/contracts/__tests__/large.ts'
import { contractsWorld, ordersApi, REPO, type ContractsWorld } from './world.ts'

setDefaultTimeout(60_000)

/** Six requirements of an orders service, with nine criteria. */
const REQUIREMENTS = `# Requirements Document: Orders

## Introduction

A shop takes orders over an API.

## Requirements
${[
  ['List my orders', ['WHEN a customer asks for their orders THEN the system SHALL answer them, newest first.', 'IF there are more than 50 orders THEN the system SHALL answer 50 and a cursor for the next ones.']],
  ['Read an order', ['WHEN a customer asks for one of their orders THEN the system SHALL answer it with its lines.', 'IF the order is another customer\'s THEN the system SHALL answer 404.']],
  ['Place an order', ['WHEN a customer sends a basket THEN the system SHALL create the order and answer 201.']],
  ['Cancel an order', ['WHEN a customer cancels an order that has not been sent THEN the system SHALL cancel it.', 'IF the order has been sent THEN the system SHALL answer 409.']],
  ['Change the delivery address', ['WHEN a customer gives a new address before the order is sent THEN the system SHALL use it.']],
  ['Download an invoice', ['WHEN a customer asks for an order\'s invoice THEN the system SHALL answer it as a PDF.']],
]
  .map(([title, criteria], i) => `
### Requirement ${i + 1}: ${title as string}

**User Story:** As a customer, I want this, so that I can shop.

#### Acceptance Criteria

${(criteria as string[]).map((c, n) => `${n + 1}. ${c}`).join('\n')}
`)
  .join('')}`

const run = Date.now().toString(36)
/** A marker in each contract of this file: never in a log line. */
const MARKER = `contract-text-${run}`
/** The routes of the six requirements and the criteria each is for. */
const ROUTES: Array<[string, string, string[]]> = [
  ['/orders', 'get', ['1.1', '1.2']],
  ['/orders', 'post', ['3.1']],
  ['/orders/{id}', 'get', ['2.1', '2.2']],
  ['/orders/{id}', 'delete', ['4.1', '4.2']],
  ['/orders/{id}/address', 'put', ['5.1']],
  ['/orders/{id}/invoice', 'get', ['6.1']],
]
/** The contract an agent drafts from them; `over` changes the criteria of some routes. */
function draft(over: Record<string, string[] | null> = {}, extra = ''): string {
  const paths = [...new Set(ROUTES.map(([path]) => path))]
  return `openapi: 3.1.0
info:
  title: Orders 📦
  version: 1.0.0
  description: ${MARKER}
paths:
${paths
  .map((path) => {
    const parameters = path.includes('{id}') ? '    parameters:\n      - { name: id, in: path, required: true, schema: { type: string } }\n' : ''
    return `  ${path}:\n${parameters}${ROUTES.filter(([p]) => p === path)
      .map(([, method, ids]) => {
        const named = `${method} ${path}` in over ? over[`${method} ${path}`] : ids
        return `    ${method}:\n${named ? `      x-requirements: [${named.map((id) => `"${id}"`).join(', ')}]\n` : ''}      responses:\n        "200": { description: Done }\n`
      })
      .join('')}`
  })
  .join('')}${extra}`
}
const EXPECTED_ROUTES = ROUTES.map(([path, method, requirements]) => ({ route: `${method.toUpperCase()} ${path}`, requirements }))

interface ToolResult {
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

let x: ContractsWorld
let app: WorldApp
let viewer: Person
const tokens: string[] = []

beforeAll(async () => {
  x = await contractsWorld('cag')
  app = x.w
  await ensureInternalAgentClient(x.w.t.db)
  viewer = await x.w.signIn(`dsi1-viewer-${run}@a.test`)
  await addMember(x.w, x.A, viewer, 'editor')
  await x.w.t.db.withOrg(x.A, (tx) => putMember(tx, x.sctx, x.ownerActor, x.projectId, viewer.userId, 'viewer'), { userId: x.owner.userId })
}, 120_000)
afterAll(async () => {
  const logs = x?.w.lines.join('\n') ?? ''
  closeSpecsContracts()
  await x?.close()
  expect(logs.includes(MARKER)).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
}, 60_000)
beforeEach(() => {
  x.w.clock.now += 61_000
})
afterEach(async () => {
  await x.flag('specs.contracts', true)
})

// ── helpers ─────────────────────────────────────────────────────────────────

/** A chat of `who` with an answer streaming, its token, and its project's skills held as read. */
async function turnOf(who: { userId: string }, projectId = x.projectId): Promise<Turn> {
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await x.w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${x.A}, ${projectId}, ${who.userId})`
  await x.w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${x.A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(x.w.t.db, { userId: who.userId, orgId: x.A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(x.w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  await x.w.t.admin`
    update spec_agent_chat_messages set skill_reads = (
      select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d
      where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null)
    where id = ${messageId}`
  return { chatId, messageId, token: issued.accessToken }
}
async function withTurn<T>(turn: Turn, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}
const callTool = (turn: Turn, name: string, args: Record<string, unknown>) => withTurn(turn, async (c) => (await c.callTool({ name, arguments: args })) as ToolResult)
const propose = (turn: Turn, args: Record<string, unknown>) => callTool(turn, 'propose_contract', { summary: 'The API of the orders', ...args })
const refusal = (r: ToolResult): string => (r.isError ? `${r.structuredContent.code}: ${r.structuredContent.message}` : 'not refused')
const said = (r: ToolResult): string => r.content.map((c) => c.text ?? '').join('')
const proposalsOf = async (turn: Turn): Promise<any[]> => ((await x.w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: any[] }>)[0]!.proposals
/** The answer is finished, as the person reads it when they press Create. */
const finish = (turn: Turn) => x.w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here is the contract.' where id = ${turn.messageId}`
const create = (who: Person | null, turn: Turn, proposalId: string) => x.call(who, 'POST', `/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId })
const contractsOf = async (specId: string): Promise<any[]> => {
  const res = await x.call(x.owner, 'GET', `/specs/${specId}/contracts`)
  expect(res.status).toBe(200)
  return res.body.items
}
const textOf = async (id: string) => ((await x.w.t.admin`select markdown from spec_documents where id = ${id}`)[0] as { markdown: string }).markdown

/** A spec with the six requirements. */
let made = 0
async function ordersSpec(requirements = REQUIREMENTS) {
  const spec = await x.aSpec(`Orders ${++made} ${run}`)
  await applyServerChange(x.A, spec.documents.requirements!, { kind: 'api', actorUserId: x.owner.userId, ref: 'dsi-1-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, requirements, kind, 'dsi-1-test'))
  await x.until(async () => (await textOf(spec.documents.requirements!)).includes('Requirement') === requirements.includes('Requirement'))
  return spec
}

// ── a drafted contract ──────────────────────────────────────────────────────

describe('a contract drafted from requirements', () => {
  test('is proposed with the criteria of each route, and added as the person when they press Create, once', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    const res = await propose(turn, { spec: spec.slug, name: 'orders.openapi.yaml', text: draft() })
    expect(refusal(res)).toBe('not refused')
    expect(res.structuredContent).toMatchObject({ routes: EXPECTED_ROUTES, routeCount: 6, proposal: { id: expect.any(String) } })
    // nothing is added before the person says so
    expect(await contractsOf(spec.specId)).toEqual([])
    const [stored] = await proposalsOf(turn)
    expect(stored).toMatchObject({ kind: 'contract', name: 'orders.openapi.yaml', format: 'openapi', spec: { id: spec.specId, slug: spec.slug }, text: draft(), repository: null, routes: EXPECTED_ROUTES, routeCount: 6, applied: null })
    await finish(turn)

    // the chat is the person's own: nobody else applies it
    expect([404, 403]).toContain((await create(x.owner, turn, stored.id)).status)
    expect((await create(null, turn, stored.id)).status).toBe(401)
    const applied = await create(x.editor, turn, stored.id)
    expect({ status: applied.status, body: applied.status === 200 ? null : applied.body }).toEqual({ status: 200, body: null })
    const [contract, ...more] = await contractsOf(spec.specId)
    expect(more).toEqual([])
    expect(contract).toMatchObject({ name: 'orders.openapi.yaml', format: 'openapi', repository: null })
    expect(await textOf(contract.id)).toBe(draft())
    expect((await proposalsOf(turn))[0].applied).toMatchObject({ contract: { id: contract.id, specSlug: spec.slug, name: 'orders.openapi.yaml' } })
    // its history says who added it
    const audited = (await x.w.t.admin`select actor_id as "by" from audit_events where org_id = ${x.A} and action = 'specs.contract.created' and target_id = ${contract.id}`) as Array<{ by: string }>
    expect(audited).toEqual([{ by: x.editor.userId }])
    // pressed again (a second tab): one contract still
    expect((await create(x.editor, turn, stored.id)).status).toBe(409)
    expect(await contractsOf(spec.specId)).toHaveLength(1)
    // the chat, opened again, names it
    const chat = await x.call(x.editor, 'GET', `/agent-chats/${turn.chatId}`)
    expect(chat.status).toBe(200)
    expect(JSON.stringify(chat.body)).toContain(`"contract":{"id":"${contract.id}"`)
  })

  test('two Creates at the same moment add one contract', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft() })
    const [stored] = await proposalsOf(turn)
    await finish(turn)
    const both = await Promise.all([create(x.editor, turn, stored.id), create(x.editor, turn, stored.id)])
    expect(both.map((r) => r.status).every((s) => s === 200 || s === 409)).toBe(true)
    expect(both.some((r) => r.status === 200)).toBe(true)
    expect(await contractsOf(spec.specId)).toHaveLength(1)
  })

  test('is refused with what is wrong: errors at their lines, routes without a criterion or with an unknown one, no route, a credential', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    const of = async (text: string) => refusal(await propose(turn, { spec: spec.slug, name: 'orders.yaml', text }))
    expect(await of(draft({}, '  /broken:\n    get:\n      responses: 12\n'))).toMatch(/^invalid_input: text: the file has 1 error; correct it and propose it again\. line \d+: /)
    expect(await of('openapi: 3.1.0\npaths: [')).toMatch(/^invalid_input: .*line \d+/)
    expect(await of('just words')).toMatch(/^invalid_input: /)
    expect(await of(draft({ 'get /orders': null, 'put /orders/{id}/address': [] }))).toBe('invalid_input: x-requirements: these routes name no acceptance criterion: GET /orders; PUT /orders/{id}/address. Give each route the ids of the criteria it is for, and leave out a route no requirement asks for.')
    expect(await of(draft({ 'get /orders': ['1.3'], 'post /orders': ['7.1'] }))).toBe('invalid_input: x-requirements: the spec has no such acceptance criterion: GET /orders (1.3); POST /orders (7.1). Use the ids of its requirements (1.2).')
    // a requirement as a whole is a requirement too
    expect(await of('openapi: 3.1.0\ninfo: { title: T, version: "1" }\npaths: {}\n')).toBe('invalid_input: text: the file describes no route. Draft the routes the requirements need.')
    const secret = await of(draft({}, `components:\n  schemas:\n    Token: { type: string, example: ghp_${'aB3dE6gH9j'.repeat(4).slice(0, 36)} }\n`))
    expect(secret).toStartWith('secret_found: ')
    expect(secret).not.toContain('ghp_')
    expect(await of(draft({}, 'components:\n  schemas:\n    Far: { $ref: "https://127.0.0.1:9/schema.json#/x" }\n'))).toMatch(/^invalid_input: .*line \d+: /)
    expect(await proposalsOf(turn)).toEqual([])
    expect(refusal(await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft({ 'get /orders': ['1'] }) }))).toBe('not refused')
  })

  test('a spec without any criterion takes a draft whose routes name none', async () => {
    const spec = await ordersSpec('# Requirements\n\nNothing decided yet.\n')
    const turn = await turnOf(x.editor)
    const res = await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft(Object.fromEntries(ROUTES.map(([p, m]) => [`${m} ${p}`, null]))) })
    expect(refusal(res)).toBe('not refused')
    expect(res.structuredContent.routes.every((r: { requirements: string[] }) => r.requirements.length === 0)).toBe(true)
  })

  test('a name that is taken, in any case of its letters, or that is no file name is refused, and the eleventh contract', async () => {
    const spec = await ordersSpec()
    const there = await x.call(x.owner, 'POST', `/specs/${spec.specId}/contracts`, { name: 'Orders.yaml', text: ordersApi() })
    expect(there.status).toBe(201)
    const turn = await turnOf(x.editor)
    const taken = refusal(await propose(turn, { spec: spec.slug, name: 'orders.YAML'.replace('YAML', 'yaml'), text: draft() }))
    expect(taken).toContain(`the spec has an API contract named Orders.yaml (document ${there.body.id}). Read it with read_spec_document and suggest your changes to it with suggest_spec_change`)
    for (const name of ['orders', '../orders.yaml', 'a/b.yaml', 'orders.txt']) await expect(propose(turn, { spec: spec.slug, name, text: draft() }).then(refusal)).resolves.toMatch(/name/)
    for (let i = 1; i < 10; i++) expect((await x.call(x.owner, 'POST', `/specs/${spec.specId}/contracts`, { name: `c${i}.yaml`, text: ordersApi() })).status).toBe(201)
    expect(refusal(await propose(turn, { spec: spec.slug, name: 'eleven.yaml', text: draft() }))).toBe('limit_reached: The spec has 10 API contracts, the most it may have.')
  })

  test('requirements that change while it waits: one that is gone refuses it, one in other words is named once it is added', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    // GET /orders is for the whole of requirement 1
    await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft({ 'get /orders': ['1'] }) })
    const [stored] = await proposalsOf(turn)
    expect(Object.keys(stored.criteriaKeys).sort()).toEqual(['1', '2.1', '2.2', '3.1', '4.1', '4.2', '5.1', '6.1'])
    await finish(turn)
    const write = async (markdown: string, sign: string) => {
      await applyServerChange(x.A, spec.documents.requirements!, { kind: 'api', actorUserId: x.owner.userId, ref: 'dsi-1-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'dsi-1-test'))
      await x.until(async () => (await textOf(spec.documents.requirements!)).includes(sign))
    }
    await write(REQUIREMENTS.replace(/\n### Requirement 6:[\s\S]*$/, '\n### Requirement 6: Nothing yet\n'), 'Nothing yet')
    const refused = await create(x.editor, turn, stored.id)
    expect([refused.status, refused.body.error?.code, refused.body.error?.details]).toEqual([409, 'conflict', { reason: 'criterion_gone', criterionId: '6.1' }])
    expect([(await proposalsOf(turn))[0].applied, await contractsOf(spec.specId)]).toEqual([null, []])
    await write(REQUIREMENTS.replace('more than 50 orders', 'more than 20 orders').replace('SHALL cancel it', 'SHALL cancel it and pay the money back'), 'more than 20 orders')
    const added = await create(x.editor, turn, stored.id)
    expect([added.status, added.body.proposal?.applied.reworded]).toEqual([200, ['1', '4.1']])
    expect(JSON.stringify(added.body)).not.toContain('criteriaKeys')
    expect(await contractsOf(spec.specId)).toHaveLength(1)
  })

  test('a name taken after the proposal is told at Create, and the proposal can be pressed again', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft() })
    const [stored] = await proposalsOf(turn)
    await finish(turn)
    const other = await x.call(x.owner, 'POST', `/specs/${spec.specId}/contracts`, { name: 'orders.yaml', text: ordersApi() })
    expect(other.status).toBe(201)
    const refused = await create(x.editor, turn, stored.id)
    expect(refused.status).toBe(409)
    expect((await proposalsOf(turn))[0].applied).toBeNull()
    expect((await x.call(x.owner, 'PATCH', `/contracts/${other.body.id}`, { name: 'old.yaml' })).status).toBeLessThan(300)
    expect((await create(x.editor, turn, stored.id)).status).toBe(200)
    expect((await contractsOf(spec.specId)).map((c) => c.name).sort()).toEqual(['old.yaml', 'orders.yaml'])
  })
})

// ── who may ─────────────────────────────────────────────────────────────────

describe('who may propose one', () => {
  test('not for a person who only reads, another project, a spec that is not there, or an approved Design phase', async () => {
    const spec = await ordersSpec()
    const args = { spec: spec.slug, name: 'orders.yaml', text: draft() }
    const readers = await turnOf(viewer)
    expect(refusal(await propose(readers, args))).toBe("forbidden: The person's role in this project does not allow them to add API contracts, so you cannot propose one. Describe the routes in your answer instead.")
    expect(await proposalsOf(readers)).toEqual([])
    const elsewhere = await x.w.t.db.withOrg(
      x.A,
      async (tx) => {
        const p = await createProject(tx, x.sctx, x.ownerActor, { name: 'Another', key: `ZZ${made}`, description: 'DSI-1', visibility: 'private' })
        await putMember(tx, x.sctx, x.ownerActor, p.id, x.editor.userId, 'editor')
        return (await createSpec(tx, x.sctx, x.ownerActor, p.id, { name: 'Hidden orders', type: 'feature' })).spec
      },
      { userId: x.owner.userId },
    )
    const turn = await turnOf(x.editor)
    for (const other of [elsewhere.id, elsewhere.slug, 'no-such-spec', Bun.randomUUIDv7()]) expect(refusal(await propose(turn, { ...args, spec: other }))).toMatch(/^not_found: /)
    expect(await proposalsOf(turn)).toEqual([])
    // proposed while the phase was open, and approved before the person pressed Create
    await propose(turn, args)
    await finish(turn)
    await x.w.t.admin`update specs set workflow = jsonb_set(workflow, '{flow}', '"design-first"') where id = ${spec.specId}`
    const approvals = await x.call(x.owner, 'GET', `/specs/${spec.specId}/approvals`)
    const design = approvals.body.phases.find((p: { phase: string }) => p.phase === 'design')
    const approved = await x.call(x.owner, 'POST', `/specs/${spec.specId}/phases/design/approve`, { revision: design.revision })
    expect({ status: approved.status, body: approved.status === 200 ? null : approved.body }).toEqual({ status: 200, body: null })
    const late = await create(x.editor, turn, (await proposalsOf(turn))[0].id)
    expect(late.status).toBe(409)
    expect((await proposalsOf(turn))[0].applied).toBeNull()
    const again = await turnOf(x.editor)
    expect(refusal(await propose(again, args))).toMatch(/^needs_person: The Design phase of this spec is approved/)
  })

  test('not while specs.contracts is off: the tool is not listed, a call says so, and Create refuses', async () => {
    const spec = await ordersSpec()
    const turn = await turnOf(x.editor)
    await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft() })
    const [stored] = await proposalsOf(turn)
    const listed = async () => withTurn(turn, async (c) => (await c.listTools()).tools.map((t) => t.name).includes('propose_contract'))
    expect(await listed()).toBe(true)
    await x.flag('specs.contracts', false)
    expect(await listed()).toBe(false)
    expect(refusal(await propose(turn, { spec: spec.slug, name: 'b.yaml', text: draft() }))).toMatch(/^feature_disabled: API contracts are turned off/)
    await finish(turn)
    const off = await create(x.editor, turn, stored.id)
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
    expect((await proposalsOf(turn))[0].applied).toBeNull()
    await x.flag('specs.contracts', true)
    expect((await create(x.editor, turn, stored.id)).status).toBe(200)
  })

  test('a person who lost the right between the answer and Create is refused', async () => {
    const spec = await ordersSpec()
    const person = await x.w.signIn(`dsi1-lost-${run}@a.test`)
    await addMember(x.w, x.A, person, 'editor')
    const role = (r: 'editor' | 'viewer') => x.w.t.db.withOrg(x.A, (tx) => putMember(tx, x.sctx, x.ownerActor, x.projectId, person.userId, r), { userId: x.owner.userId })
    await role('editor')
    const turn = await turnOf(person)
    await propose(turn, { spec: spec.slug, name: 'orders.yaml', text: draft() })
    const [stored] = await proposalsOf(turn)
    await finish(turn)
    await role('viewer')
    expect((await create(person, turn, stored.id)).status).toBe(403)
    expect(await contractsOf(spec.specId)).toEqual([])
  })
})

// ── a file of a repository ──────────────────────────────────────────────────

describe('an API file of a connected repository', () => {
  const PLAIN = ordersApi().replace('      x-requirements: ["1.1"]\n', '').replace('title: Orders', `title: Orders # ${MARKER}`)

  test('is read first, then proposed with the criteria of its routes, which Create writes into the file it adds', async () => {
    const spec = await ordersSpec()
    await x.commit({ 'api/taken.yaml': PLAIN })
    const turn = await turnOf(x.editor)
    const args = { spec: spec.slug, name: 'orders.yaml' }
    const first = await propose(turn, { ...args, repository: { path: 'api/taken.yaml' } })
    expect(refusal(first)).toBe('not refused')
    expect(first.structuredContent).toEqual({ proposal: null, routes: [{ route: 'GET /orders', requirements: [] }, { route: 'GET /orders/{id}', requirements: [] }], routeCount: 2 })
    expect(said(first)).toContain('Nothing is proposed yet.')
    expect(await proposalsOf(turn)).toEqual([])

    const wrong = await propose(turn, { ...args, repository: { path: 'api/taken.yaml', requirements: [{ route: 'GET /orders', requirements: ['9.9'] }] } })
    expect(refusal(wrong)).toContain('requirements: the spec has no such acceptance criterion: GET /orders (9.9)')
    const unknown = await propose(turn, { ...args, repository: { path: 'api/taken.yaml', requirements: [{ route: 'PATCH /orders', requirements: ['1.1'] }] } })
    expect(refusal(unknown)).toContain('requirements: the file has no such route: PATCH /orders')

    const second = await propose(turn, { ...args, repository: { path: 'api/taken.yaml', repository: REPO.toUpperCase(), requirements: [{ route: 'GET /orders', requirements: ['1.1', '1.2'] }] } })
    expect(refusal(second)).toBe('not refused')
    expect(said(second)).toContain('1 of its routes name no requirement: GET /orders/{id}.')
    const [stored] = await proposalsOf(turn)
    expect(stored).toMatchObject({ kind: 'contract', text: null, repository: { repositoryId: x.repositoryId, fullName: REPO, path: 'api/taken.yaml' }, takenOver: [{ route: 'GET /orders', requirements: ['1.1', '1.2'] }] })
    await finish(turn)
    const applied = await create(x.editor, turn, stored.id)
    expect({ status: applied.status, body: applied.status === 200 ? null : applied.body }).toEqual({ status: 200, body: null })
    const [contract] = await contractsOf(spec.specId)
    expect(contract.repository).toMatchObject({ repositoryId: x.repositoryId, path: 'api/taken.yaml' })
    const text = await textOf(contract.id)
    expect(text).toContain('x-requirements: ["1.1", "1.2"]')
    // the rest of the file is as the repository has it
    expect(text.split('\n').filter((l) => !l.includes('x-requirements')).join('\n')).toBe(PLAIN)
  })

  test('is told when it is not there, no API file, or the project has no such repository', async () => {
    const spec = await ordersSpec()
    await x.commit({ 'api/words.yaml': 'hello: world\n' })
    const turn = await turnOf(x.editor)
    const of = async (repository: Record<string, unknown>) => refusal(await propose(turn, { spec: spec.slug, name: 'orders.yaml', repository }))
    expect(await of({ path: 'api/missing.yaml' })).toMatch(/^not_found: path: /)
    expect(await of({ path: 'api/words.yaml' })).toMatch(/^invalid_input: path: the file is no OpenAPI or AsyncAPI file/)
    expect(await of({ path: 'api/words.yaml', repository: 'octo-org/secret' })).toBe(`repository_not_connected: repository: the project is not connected to octo-org/secret; it is connected to ${REPO}.`)
    for (const path of ['../../etc/passwd.yaml', '/api/openapi.yaml', 'https://example.test/openapi.yaml']) expect(await of({ path })).toMatch(/path/)
    expect(await proposalsOf(turn)).toEqual([])
  })
})

// ── reading them ────────────────────────────────────────────────────────────

describe('the reads of the server', () => {
  test('list a spec\'s contracts by name, read one as its text, and take a suggestion for it', async () => {
    const spec = await ordersSpec()
    const ids: string[] = []
    for (const name of ['orders.yaml', 'events.yaml']) {
      const made = await x.call(x.owner, 'POST', `/specs/${spec.specId}/contracts`, { name, text: draft() })
      expect(made.status).toBe(201)
      ids.push(made.body.id)
    }
    const turn = await turnOf(x.editor)
    const listed = await callTool(turn, 'list_spec_documents', { project: 'CCAG' })
    expect(refusal(listed)).toBe('not refused')
    const mine = JSON.stringify(listed.structuredContent)
    for (const [i, name] of ['orders.yaml', 'events.yaml'].entries()) expect(mine).toContain(`"name":"${name}"`), expect(mine).toContain(ids[i]!)
    const read = await callTool(turn, 'read_spec_document', { document: ids[0] })
    expect(refusal(read)).toBe('not refused')
    expect(read.structuredContent.markdown).toBe(draft())
    // two contracts: which one must be said
    expect(refusal(await callTool(turn, 'read_spec_document', { spec: spec.slug, kind: 'contract' }))).toMatch(/^ambiguous_item: /)
    const suggested = await callTool(turn, 'suggest_spec_change', { document: ids[0], kind: 'replace', quote: { exact: 'title: Orders 📦' }, text: 'title: Orders of a shop', note: 'Say whose' })
    expect(refusal(suggested)).toBe('not refused')
    expect(JSON.stringify(suggested.structuredContent)).toContain(`/s/${spec.slug}/contract/orders.yaml?suggestion=`)
    expect(await textOf(ids[0]!)).toBe(draft())
  })

  test('say where each route of a long contract begins, so that one of them is read without the rest', async () => {
    const spec = await ordersSpec()
    const text = largeContract(700)
    const made = await x.call(x.owner, 'POST', `/specs/${spec.specId}/contracts`, { name: 'large.yaml', text })
    expect(made.status).toBe(201)
    const turn = await turnOf(x.editor)
    const saidOf = (r: ToolResult) => r.content.map((c: { text?: string }) => c.text ?? '').join('\n')
    const read = await callTool(turn, 'read_spec_document', { document: made.body.id })
    // the start only: a whole page of it would go into a file of the session, and only a summary to the model
    expect(read.structuredContent).toMatchObject({ offset: 0, total: text.length, truncated: true, markdown: text.slice(0, 4000) })
    expect(saidOf(read)).toContain('Routes (700): /orders0/{id}: GET ')
    expect(saidOf(read).length).toBeLessThan(40_000)
    const at = Number(/\/orders612\/\{id\}: GET (\d+)/.exec(saidOf(read))![1])
    const one = await callTool(turn, 'read_spec_document', { document: made.body.id, offset: at, limit: 500 })
    expect(one.structuredContent.markdown).toStartWith('    get:\n      operationId: readOrder612\n')
    // what the route refers to is one more read away
    expect(saidOf(one)).not.toContain('Routes (')
    const schema = Number(/Components this page refers to: schemas\/Order612 (\d+)/.exec(saidOf(one))![1])
    expect((await callTool(turn, 'read_spec_document', { document: made.body.id, offset: schema, limit: 14 })).structuredContent.markdown).toBe('    Order612:\n')
    expect((await callTool(turn, 'read_spec_document', { document: made.body.id, limit: 100_000 })).structuredContent.markdown).toHaveLength(100_000)
  })
})
