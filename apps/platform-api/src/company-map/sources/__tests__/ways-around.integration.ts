/** PRV-3 (#2478): ways around the walls of the list of sources (CMP-3). Each of these tests stands in docs/security/company-map-tries.md. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { NETWORK, place, type SourcesWorld, sourcesWorld } from './sources-world.ts'

const CRM = place(`crm.${NETWORK}`, 'crm')
let m: SourcesWorld

beforeAll(async () => { m = await sourcesWorld() }, 120_000)
afterAll(async () => { await m?.close() }, 60_000)
beforeEach(async () => { await m.clear() })

const told = (name: string) => ({ name, schema: 'public', about: `About ${name}`, columns: [{ name: `${name}_secret`, type: 'integer', about: null }], references: [] })

describe('what Cowork keeps to itself, told by a Runtime that reaches the same database', () => {
  async function both(isRead: boolean) {
    const id = await m.connect('CRM', CRM)
    const house = await m.runtime('House')
    await m.join('crm', await m.tells(house, 'crm-prod', CRM, { tables: [told('orders'), told('layoffs'), told('bonuses')] }))
    if (!isRead) await m.w.t.admin`update data_connections set catalogue_at = null where id = ${id}`
  }
  test.each([['is read', true], ['was not read yet', false]])('no table, no column, no schema and no number of it, when the database of Cowork %s', async (_, isRead) => {
    await both(isRead)
    const from = m.answers.length
    const [source] = (await m.list(m.P.editor)).items
    expect(source!.tables).toBe(isRead ? 1 : null)
    expect(source!.ways.find(({ kind }) => kind === 'runtime')).toMatchObject({ tables: null, readAt: null })
    await m.source('crm', m.P.editor)
    const page = (await m.api.call(m.P.editor, 'GET', m.sourcesAt('crm/tables'))).body as { items: Array<{ name: string }>; schemas: unknown[] }
    expect([page.items.map(({ name }) => name), page.schemas]).toEqual(isRead ? [['orders'], [{ name: 'public', tables: 1 }]] : [[], []])
    for (const name of ['layoffs', 'bonuses']) expect((await m.api.call(m.P.editor, 'GET', m.sourcesAt(`crm/table?schema=public&name=${name}`))).status).toBe(404)
    expect((await m.api.call(m.P.editor, 'GET', m.sourcesAt('crm/tables?query=layoffs'))).body.items).toEqual([])
    expect(m.answers.slice(from).join('\n')).not.toMatch(/layoffs|bonuses|_secret/)
    // whoever looks after the databases sees what there is
    if (!isRead) expect((await m.api.call(m.P.admin, 'GET', m.sourcesAt('crm/table?schema=public&name=layoffs'))).status).toBe(200)
  })
})

describe('that something is there, told by what changes', () => {
  test('a source that is joined with one that the person may not see looks the same to them afterwards, and so does one that is taken apart', async () => {
    await m.connect('Sales', CRM)
    await m.connect('Board', place(`board.${NETWORK}`, 'crm'), { people: [m.P.owner] })
    const seen = async () => JSON.stringify([(await m.list(m.P.editor)), await m.source('sales', m.P.editor)])
    const before = await seen()
    m.w.clock.now += 60_000
    await m.join('sales', { kind: 'source', key: 'board' })
    expect(await seen()).toBe(before)
    m.w.clock.now += 60_000
    await m.separate('sales', ({ name }) => name === 'Board')
    expect(await seen()).toBe(before)
    await m.join('board', { kind: 'source', key: 'sales' })
    expect(await seen()).toBe(before)
  })
  test('the key of a part that is closed, of another organisation and of nobody answer the same', async () => {
    await m.connect('Sales', CRM)
    await m.connect('Board', place(`board.${NETWORK}`, 'crm'), { people: [m.P.owner] })
    await m.join('sales', { kind: 'source', key: 'board' })
    const said = async (path: string) => { const { status, body } = await m.api.call(m.P.editor, 'GET', m.sourcesAt(path)); const { requestId: _, ...error } = body.error as { requestId: string }; return [status, error] }
    for (const rest of ['', '/tables', '/table?schema=public&name=orders']) expect(await said(`board${rest}`)).toEqual(await said(`nobody${rest}`))
  })
})

describe('ids of somebody else, and texts that are more than a name', () => {
  test('a database and a Runtime of another organisation are not there, in the same words as ones that nobody has', async () => {
    const B = m.c.orgB.id
    const [foreign, mine] = [await m.runtime('Theirs', ['finance'], B), { kind: 'source', key: 'crm' } as const]
    await m.connect('CRM', CRM)
    const way = await m.tells(foreign, 'their-db', CRM, { orgId: B })
    const nobodys = { ...way, runtimeId: Bun.randomUUIDv7() }
    const said = async (path: string, body: object) => { const { status, body: answer } = await m.api.call(m.P.owner, 'POST', m.sourcesAt(path), body); const { requestId: _, ...error } = answer.error as { requestId: string }; return [status, error] }
    for (const ways of [[way], [nobodys]]) expect(await said('take-in', { ways })).toEqual(await said('take-in', { ways: [nobodys] }))
    for (const other of [way, nobodys]) {
      const { version } = await m.source('crm')
      expect(await said('crm/join', { expectedVersion: version, with: other })).toEqual(await said('crm/join', { expectedVersion: version, with: nobodys }))
      expect(await said('apart', { one: mine, other })).toEqual(await said('apart', { one: mine, other: nobodys }))
    }
    expect((await m.call(m.P.admin, 'GET', m.sourcesAt('found'), undefined, 200) as { total: number }).total).toBe(0)
  })
  test('signs that nobody sees or that turn a line around are no part of a name, and a second source cannot look like the first', async () => {
    await m.connect('CRM', CRM)
    const house = await m.runtime('House')
    const ways = [await m.tells(house, 'mes', place(`mes.${NETWORK}`, 'mes'))]
    for (const name of ['C\u200bRM', 'CRM\u202e', '\u2066CRM\u2069', 'CRM\u00ad', ' CRM ', 'crm']) {
      const { status, text } = await m.api.call(m.P.owner, 'POST', m.sourcesAt(), { name, ways })
      expect([name, status === 400 || status === 409], text).toEqual([name, true])
    }
    expect((await m.list()).total).toBe(1)
  })
  test('cursors and searches that somebody made up give a page or a plain refusal', async () => {
    await m.connect('CRM', CRM)
    const cursor = (value: unknown) => encodeURIComponent(Buffer.from(JSON.stringify(value)).toString('base64url'))
    for (const value of [['x', Bun.randomUUIDv7()], ['\u0000', Bun.randomUUIDv7()], ['x', "'; select 1"], [1, 2], {}, ['a'.repeat(5_000), Bun.randomUUIDv7()], null]) {
      for (const path of ['?cursor=', 'crm/tables?cursor=']) expect([200, 400]).toContain((await m.api.call(m.P.editor, 'GET', `${m.sourcesAt()}${path.startsWith('?') ? path : `/${path}`}${cursor(value)}`)).status)
    }
    for (const query of ['%', '_', '\\', "' or true --", '%00', '%E2%80%AE', 'a '.repeat(90)]) expect([200, 400]).toContain((await m.api.call(m.P.editor, 'GET', `${m.sourcesAt()}?query=${query.startsWith('%0') || query.startsWith('%E') ? query : encodeURIComponent(query)}`)).status)
    expect((await m.list(m.P.editor, `query=${encodeURIComponent('%')}`)).items).toEqual([])
  })
})
