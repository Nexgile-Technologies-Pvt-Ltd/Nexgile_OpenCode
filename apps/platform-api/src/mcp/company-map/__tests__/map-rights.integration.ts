/** USE-8: who gets the company map and its systems through another AI tool, and who does not. Each way to less is tried with the next call, because a tool stays connected for months. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MAP_MCP_TOOL_NAMES, type MapMcpToolName } from '@nexgile/platform-client/company-map-mcp-tools'
import { HOME, OFFICE, onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { addMember, type Person } from '../../../../test/helpers/two-orgs.ts'
import { ONE_SOURCE, openTurnover, TURNOVER_OF_OPEN } from '../../../company-map/across/__tests__/across-world.ts'
import { COMPANY_MAP_FLAG } from '../../../company-map/flag.ts'
import { DATA_FLAG } from '../../../data-connections/env.ts'
import { call, MAP, mapWorld, type MapWorld, type SignIn } from './map-world.ts'

let a: MapWorld
let orgA: string
beforeAll(async () => {
  a = await mapWorld()
  orgA = a.x.c.orgA.slug
  // it rests on no system, so everybody in the organisation reads it
  await a.write('word/sales-year', { title: 'Sales year', description: 'It begins on the first of February.' })
  await a.approve('word/sales-year')
}, 120_000)
afterAll(() => a?.close(), 60_000)

const SEARCH = { query: 'turnover' }
const PROPOSAL = { proposals: [{ kind: 'word', content: { title: 'Made-up word', description: 'Something.' }, from: 'a test' }] }
const mapOf = (names: string[]): string[] => names.filter((name) => (MAP_MCP_TOOL_NAMES as string[]).includes(name))
/** The scopes that a refused call names. */
const asksFor = (headers: Headers): string[] | undefined => /error="insufficient_scope", scope="([^"]+)"/.exec(headers.get('www-authenticate') ?? '')?.[1]?.split(' ')
let people = 0
async function newcomer(role: 'owner' | 'admin' | 'editor' | 'viewer' = 'editor', orgId: string | null = a.x.A): Promise<Person> {
  const person = await a.x.w.signIn(`use8-${++people}-${Date.now().toString(36)}@a.test`)
  if (orgId) await addMember(a.x.w, orgId, person, role)
  return person
}

describe('the right that a person gives', () => {
  test('a tool that was connected for Specs sees none of them, and hears which right to ask for; what it has stays', async () => {
    const who = await newcomer()
    const old = await a.signIn(who, ['specs:read', 'specs:write'])
    const tools = await a.tools(old)
    expect(mapOf(tools)).toEqual([])
    const refused = await a.mcp(old, call('company_map_search', SEARCH))
    expect([refused.status, asksFor(refused.headers)]).toEqual([403, ['company_map:read', 'specs:read', 'specs:write']])
    expect(refused.body.error.message).toContain('company_map:read')
    const ask = await a.mcp(old, call('data_ask', { question: ONE_SOURCE }))
    expect([ask.status, asksFor(ask.headers)]).toEqual([403, ['company_map:read', 'data:read', 'specs:read', 'specs:write']])
    // the person allows it later: the new token has it, and the one of before does not get it by itself
    const now = await a.signIn(who, ['company_map:read'])
    expect(mapOf(await a.tools(now))).toEqual(['company_map_search', 'company_map_read'])
    expect(await a.tools(old)).toEqual(tools)
    expect((await a.mcp(old, call('company_map_search', SEARCH))).status).toBe(403)
  })
  test('the map alone: it reads, hears nothing about asking, and no value comes out', async () => {
    const who = await a.signIn(await newcomer(), ['company_map:read'])
    expect((await a.use(who, 'company_map_search', SEARCH)).text).not.toContain('data_ask')
    const { answer, text } = await a.use(who, 'company_map_read', { entries: ['number/turnover'] })
    expect([answer.ask, text.includes('data_ask')]).toEqual([undefined, false])
    for (const [name, args, missing] of [['data_ask', { question: ONE_SOURCE }, 'data:read'], ['data_explain', { question: Bun.randomUUIDv7() }, 'data:read'], ['company_map_propose', PROPOSAL, 'company_map:write']] as const) {
      const { status, headers, body } = await a.mcp(who, call(name, args))
      expect([name, status, asksFor(headers)?.includes(missing), body.error.message.includes(`the ${missing} scope`)]).toEqual([name, 403, true, true])
      expect((await a.calls(name)).at(-1)).toMatchObject({ outcome: 'denied', code: 'insufficient_scope' })
    }
  })
  test('taken back, it stops with the next call', async () => {
    const who = await newcomer()
    const tool = await a.signIn(who)
    await a.use(tool, 'data_ask', { question: ONE_SOURCE })
    expect((await a.x.api.call(who, 'DELETE', `/api/v1/me/oauth-grants/${tool.id}`)).status).toBeLessThan(300)
    for (const [name, args] of [['company_map_search', SEARCH], ['data_ask', { question: ONE_SOURCE }], ['company_map_propose', PROPOSAL]] as const) expect([name, (await a.mcp(tool, call(name, args))).status]).toEqual([name, 401])
  })
})

describe('the person', () => {
  test('owners, admins and editors ask; a viewer looks at the map and hears that their role gives no more', async () => {
    for (const who of [a.owner, a.admin, a.editor]) expect((await a.use(await a.signIn(who), 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows).toEqual([[openTurnover()]])
    const victor = await a.signIn(a.viewer)
    // somebody who asks no system sees in the map what rests on none, here as in Nexgile
    expect((await a.use(victor, 'company_map_search', { query: 'sales year turnover' })).answer.entries.map(({ entry }) => entry)).toEqual(['word/sales-year'])
    const { answer } = await a.use(victor, 'company_map_read', { entries: ['word/sales-year', 'number/turnover'] })
    expect([answer.entries.length, answer.notFound, answer.ask]).toEqual([1, ['number/turnover'], undefined])
    for (const [name, args] of [['data_ask', { question: ONE_SOURCE }], ['company_map_propose', PROPOSAL]] as const) {
      const { code, message } = await a.refused(victor, name, args)
      expect([name, code, message]).toEqual([name, 'forbidden', expect.stringContaining('because of their role')])
      expect((await a.calls(name)).at(-1)).toMatchObject({ outcome: 'denied' })
    }
  })
  test('somebody of another organisation finds nothing of this one: no entry, no question, not its name', async () => {
    const grace = await a.signIn(a.x.outsider)
    const { answer: { question } } = await a.use(await a.signIn(a.editor), 'data_ask', { question: ONE_SOURCE })
    expect((await a.use(grace, 'company_map_search', SEARCH)).answer).toMatchObject({ organisation: a.x.c.orgB.slug, entries: [] })
    expect((await a.use(grace, 'company_map_read', { entries: ['number/turnover'] })).answer).toMatchObject({ entries: [], notFound: ['number/turnover'] })
    for (const [name, args] of [['company_map_search', SEARCH], ['data_ask', { question: ONE_SOURCE }], ['data_explain', { question }], ['company_map_propose', PROPOSAL]] as const) {
      const { code, message } = await a.refused(grace, name, { ...args, organisation: orgA })
      expect([name, code]).toEqual([name, 'not_found'])
      expect(message).toContain(a.x.c.orgB.slug)
    }
    expect((await a.refused(grace, 'data_explain', { question })).code).toBe('not_found')
    expect((await a.refused(grace, 'data_ask', { question: ONE_SOURCE })).code).toBe('invalid_input')
  })
  test('what a colleague asked is not explained here, an admin neither', async () => {
    const { answer: { question } } = await a.use(await a.signIn(a.editor), 'data_ask', { question: ONE_SOURCE })
    expect((await a.refused(await a.signIn(a.admin), 'data_explain', { question })).code).toBe('not_found')
  })
  test('of a system that the person may not ask nothing is said but that there is more, and nothing is asked', async () => {
    const mia = await a.signIn(await newcomer())
    await a.set(a.erp, { audience: { of: 'people', people: [a.owner.userId] } })
    try {
      expect((await a.use(mia, 'company_map_search', SEARCH)).answer.entries.map(({ entry }) => entry)).not.toContain('number/turnover')
      const { answer, text } = await a.use(mia, 'company_map_read', { entries: ['thing/customer', 'object/invoice'] })
      expect(answer.notFound).toEqual(['object/invoice'])
      expect(JSON.stringify(answer.entries)).not.toContain('debtor')
      expect(answer.entries[0]!.leftOut).toContain('may not ask')
      expect(text).not.toContain('sales.invoices')
      const { code, message } = await a.refused(mia, 'data_ask', { question: TURNOVER_OF_OPEN })
      expect([code, message.includes('ERP'), message.includes('sales.invoices')]).toEqual(['invalid_input', false, false])
    } finally {
      await a.reset()
    }
  })
  test('each person gets their own rows, as in Nexgile', async () => {
    const all = { schema: 'sales', column: null, is: null, field: null }
    await a.set(a.crm, { rows: { by: 'column', tables: [{ ...all, name: 'accounts', sees: 'own', column: 'region', is: 'field', field: 'region' }, { ...all, name: 'complaints', sees: 'all' }] } })
    try {
      await a.fields(a.editor, { region: ['North'] })
      const { answer } = await a.use(await a.signIn(a.editor), 'data_ask', { question: 'select region, count(*) as n from account group by region' })
      expect(answer.rows.map(([region]) => region)).toEqual(['North'])
      expect(answer.say.join(' ')).toContain('Only the rows that you may see: accounts.')
    } finally {
      await a.fields(a.editor, {})
      await a.reset()
    }
  })
  test('out of the organisation, or with less to do in it: the next call says so', async () => {
    const who = await newcomer()
    const tool = await a.signIn(who)
    await a.use(tool, 'data_ask', { question: ONE_SOURCE })
    await a.sql`update memberships set role = 'viewer' where org_id = ${a.x.A} and user_id = ${who.userId}`
    expect((await a.refused(tool, 'data_ask', { question: ONE_SOURCE })).code).toBe('forbidden')
    await a.sql`delete from memberships where org_id = ${a.x.A} and user_id = ${who.userId}`
    expect(mapOf(await a.tools(tool))).toEqual([])
    expect((await a.refused(tool, 'company_map_search', SEARCH)).message).toContain('no organisation')
  })
  test('in two organisations it asks which one, and never mixes them', async () => {
    const both = await newcomer()
    await addMember(a.x.w, a.x.c.orgB.id, both, 'editor')
    const tool = await a.signIn(both)
    const { code, details } = await a.refused(tool, 'company_map_search', SEARCH)
    expect([code, details.organisations.toSorted()]).toEqual(['invalid_input', [orgA, a.x.c.orgB.slug].toSorted()])
    expect((await a.use(tool, 'company_map_search', { ...SEARCH, organisation: orgA })).answer.entries.length).toBeGreaterThan(0)
    expect((await a.use(tool, 'company_map_search', { ...SEARCH, organisation: a.x.c.orgB.slug })).answer.entries).toEqual([])
    const { answer: { question } } = await a.use(tool, 'data_ask', { question: ONE_SOURCE, organisation: orgA })
    expect((await a.refused(tool, 'data_explain', { question, organisation: a.x.c.orgB.slug })).code).toBe('not_found')
    // one that is suspended keeps nobody from the other
    await a.sql`update organizations set suspended_at = now(), suspended_reason = 'abuse', suspended_by = 'test' where id = ${a.x.c.orgB.id}`
    try {
      expect((await a.use(tool, 'company_map_search', { ...SEARCH, organisation: orgA })).answer.entries.length).toBeGreaterThan(0)
      expect((await a.refused(tool, 'company_map_search', { ...SEARCH, organisation: a.x.c.orgB.slug })).code).toBe('forbidden')
    } finally {
      await a.sql`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${a.x.c.orgB.id}`
    }
  })
  test('an organisation that is reached from its own addresses alone gives nothing elsewhere', async () => {
    const tool = await a.signIn(a.editor)
    const copies = [{ deps: a.deps() }]
    await onlyFromOffice(a.x.w, a.x.A, 'on', copies)
    try {
      for (const [name, args] of [['company_map_search', SEARCH], ['data_ask', { question: ONE_SOURCE }], ['company_map_propose', PROPOSAL]] as const) {
        const { body } = await a.mcp(tool, call(name, args), { headers: { 'x-test-ip': HOME } })
        expect([name, body.result?.structuredContent?.details?.reason]).toEqual([name, 'address_refused'])
      }
      expect((await a.use(tool, 'company_map_search', SEARCH, { headers: { 'x-test-ip': OFFICE } })).answer.entries.length).toBeGreaterThan(0)
    } finally {
      await onlyFromOffice(a.x.w, a.x.A, null, copies)
    }
  })
})

describe('API tokens', () => {
  test('a personal one has the same rights under the same names, in its one organisation', async () => {
    const all = await a.token(a.editor, ['company_map:read', 'data:read'])
    expect(mapOf(await a.tools(all))).toEqual(['company_map_search', 'company_map_read', 'data_ask', 'data_explain'])
    expect((await a.use(all, 'data_ask', { question: TURNOVER_OF_OPEN })).answer.rows).toEqual([[openTurnover()]])
    const refused = await a.mcp(all, call('company_map_propose', PROPOSAL))
    expect([refused.status, refused.body.error.message]).toEqual([403, expect.stringContaining('this needs the company_map:write scope. Use an API token that has it.')])
    const other = await a.mcp(await a.token(a.editor, ['workspaces:read']), call('company_map_search', SEARCH))
    expect([other.status, other.body.error.details.requiredScopes]).toEqual([403, expect.arrayContaining(MAP)])
  })
  test('the token of a service looks at the map, and gets no value and proposes nothing, whatever it may elsewhere', async () => {
    const service = await a.token(null, ['company_map:read', 'company_map:write', 'data:read', 'specs:read', 'specs:write'])
    expect(await a.tools(service)).toEqual(['company_map_search', 'company_map_read'])
    const { answer } = await a.use(service, 'company_map_read', { entries: ['number/turnover', 'word/sales-year'] })
    expect([answer.entries.map(({ entry }) => entry), answer.ask]).toEqual([['number/turnover', 'word/sales-year'], undefined])
    for (const [name, args] of [['data_ask', { question: ONE_SOURCE }], ['company_map_propose', PROPOSAL]] as const) {
      const { status, body } = await a.mcp(service, call(name, args))
      expect([name, status, body.error.message]).toEqual([name, 403, expect.stringContaining('works for no person')])
    }
    expect((await a.mcp(await a.token(null, ['data:read', 'specs:read']), call('company_map_search', SEARCH))).status).toBe(401)
    expect((await a.calls('company_map_read')).at(-1)).toMatchObject({ outcome: 'success' })
  })
})

describe('the organisation', () => {
  test('an administrator keeps other AI tools out: at once, for everybody, and Specs goes on', async () => {
    const tool = await a.signIn(await newcomer(), ['specs:read', ...MAP])
    const open = await a.tools(tool)
    expect((await a.x.api.call(a.editor, 'PATCH', `/api/v1/orgs/${a.x.A}/company-map`, { otherTools: false })).status).toBe(403)
    await a.letIn(false)
    try {
      expect(await a.tools(tool)).toEqual(open.filter((name) => !mapOf([name]).length))
      for (const [name, args] of [['company_map_search', SEARCH], ['data_ask', { question: ONE_SOURCE }], ['company_map_propose', PROPOSAL]] as Array<[MapMcpToolName, object]>) {
        const { code, message } = await a.refused(tool, name, { ...args })
        expect([name, code, message]).toEqual([name, 'feature_disabled', expect.stringContaining('An administrator of the organisation keeps other AI tools out')])
      }
      // a chat in Nexgile asks as before
      expect((await a.ask(ONE_SOURCE)).question.state).toBe('ok')
    } finally {
      await a.letIn(true)
    }
    expect(await a.tools(tool)).toEqual(open)
  })
  test('with the switch off there is nothing of it: the tools, the words and the refusals are those of before', async () => {
    const tool = await a.signIn(await newcomer(), ['specs:read', ...MAP])
    const plain = await a.signIn(await newcomer(), ['specs:read'])
    const service = await a.token(null, ['company_map:read'])
    const had = await a.token(a.editor, ['company_map:read', 'data:read'])
    const reader = await a.token(a.editor, ['specs:read', 'company_map:read'])
    /** Whether the list says anything of a map: `list_terms` does, to whoever hears of it there. */
    const says = async (who: typeof tool) => /company.?map/i.test(JSON.stringify((await a.mcp(who, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).body))
    expect([await says(tool), await says(reader), await says(plain)]).toEqual([true, true, false])
    await a.flag(COMPANY_MAP_FLAG, false)
    try {
      expect([await says(tool), await says(reader), await says(plain)]).toEqual([false, false, false])
      expect(await a.tools(tool)).toEqual(await a.tools(plain))
      expect((await a.refused(tool, 'company_map_search', SEARCH)).code).toBe('feature_disabled')
      // somebody who never had them hears what they hear of any made-up tool
      const [mine, madeUp] = [await a.mcp(plain, call('data_ask', {}, { id: 7 })), await a.mcp(plain, call('data_asks', {}, { id: 7 }))]
      expect([mine.status, JSON.stringify(mine.body).replaceAll('data_ask', 'X')]).toEqual([madeUp.status, JSON.stringify(madeUp.body).replaceAll('data_asks', 'X')])
      expect([(await a.mcp(service, call('company_map_search', SEARCH))).status, (await a.mcp(had, call('company_map_search', SEARCH))).status]).toEqual([401, 403])
      expect((await a.mcp(service, call('company_map_search', SEARCH))).body.error.message).not.toContain('company map')
      expect(JSON.stringify((await a.x.api.call(null, 'GET', '/.well-known/oauth-protected-resource/mcp')).body)).not.toContain('company_map')
    } finally {
      await a.flag(COMPANY_MAP_FLAG, true)
    }
    expect((await a.x.api.call(null, 'GET', '/.well-known/oauth-protected-resource/mcp')).body.scopes_supported).toEqual(expect.arrayContaining(MAP))
    expect((await a.mcp(null, { jsonrpc: '2.0', id: 1, method: 'ping' })).headers.get('www-authenticate')).toContain('company_map:read')
  })
  test('turned on for one organisation it is there for that one alone, and a tool of somebody in both never hears of the other', async () => {
    const both = await newcomer()
    await addMember(a.x.w, a.x.c.orgB.id, both, 'editor')
    const [grace, tool] = [await a.signIn(a.x.outsider), await a.signIn(both)]
    await a.offFor(COMPANY_MAP_FLAG, a.x.c.orgB.id)
    try {
      expect(mapOf(await a.tools(grace))).toEqual([])
      expect(await a.refused(grace, 'company_map_search', SEARCH)).toMatchObject({ code: 'feature_disabled', message: expect.not.stringContaining(orgA) })
      // with one that has it there is nothing to choose
      expect((await a.use(tool, 'company_map_search', SEARCH)).answer.organisation).toBe(orgA)
      const { code, message } = await a.refused(tool, 'company_map_search', { ...SEARCH, organisation: a.x.c.orgB.slug })
      expect([code, message]).toEqual(['not_found', expect.stringContaining(`There is one in: ${orgA}.`)])
    } finally {
      await a.offFor(COMPANY_MAP_FLAG, null)
    }
    await a.offFor(DATA_FLAG, a.x.c.orgB.id)
    try {
      expect(mapOf(await a.tools(grace))).toEqual(['company_map_search', 'company_map_read', 'company_map_propose'])
      expect((await a.refused(tool, 'data_ask', { question: ONE_SOURCE, organisation: a.x.c.orgB.slug })).code).toBe('feature_disabled')
      expect((await a.use(tool, 'data_ask', { question: ONE_SOURCE, organisation: orgA })).answer.rows).toHaveLength(1)
    } finally {
      await a.offFor(DATA_FLAG, null)
    }
  })
  test('while the systems cannot be asked the map is read, and a question says so', async () => {
    const tool = await a.signIn(a.editor)
    await a.flag(DATA_FLAG, false)
    try {
      expect(mapOf(await a.tools(tool))).toEqual(['company_map_search', 'company_map_read', 'company_map_propose'])
      expect((await a.use(tool, 'company_map_search', SEARCH)).text).not.toContain('data_ask')
      const { code, message } = await a.refused(tool, 'data_ask', { question: ONE_SOURCE })
      expect([code, message]).toEqual(['feature_disabled', expect.stringContaining('give no number')])
    } finally {
      await a.flag(DATA_FLAG, true)
    }
  })
})

test('nothing of an answer is kept: not in the record, not in the log of the calls', async () => {
  const tool = await a.signIn(a.editor)
  const { answer } = await a.use(tool, 'data_ask', { question: TURNOVER_OF_OPEN })
  const value = openTurnover()
  const kept = [await a.sql`select row_to_json(q)::text as t from data_questions_across q`, await a.sql`select row_to_json(q)::text as t from data_questions q`, await a.sql`select row_to_json(e)::text as t from audit_events e`, await a.sql`select row_to_json(r)::text as t from idempotency_keys r`]
  expect(answer.rows).toEqual([[value]])
  for (const rows of kept as unknown as Array<Array<{ t: string }>>) expect(rows.filter(({ t }) => t.includes(value))).toEqual([])
})
