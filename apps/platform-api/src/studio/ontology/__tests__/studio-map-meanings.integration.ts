/**
 * What the tables mean (DAT-4) in the business map of a project: a table that agents may be asked about, and a number with one meaning. Both go
 * through the same review as every other entry, and nobody can approve one that names a column which is not there.
 * Run by `bun run test:platform studio` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput } from '@nexgile/platform-client'
import { mapWorld, SALES, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)

let m: MapWorld
beforeAll(async () => {
  m = await mapWorld('dat4')
}, 120_000)
// a person may decide 120 times in a minute, and these tests are faster than a person
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

const [ORDER, TURNOVER, ON_TIME] = ['object/order', 'number/turnover', 'number/orders-on-time']
const [ORDER_FILE, TURNOVER_FILE] = ['ontology/objects/order.yaml', 'ontology/numbers/turnover.yaml']
/** The file of `SALES` with other words in it. */
function edited(path: string, was: string, is: string): StudioFileInput {
  const { content } = SALES.find((file) => file.path === path)!
  expect(content).toContain(was)
  return { path, content: content.replace(was, is) }
}
const problemsOf = async (id: string, key: string) => (await m.entry(id, key)).problems.map(({ path, message }) => `${path.join('.')}: ${message}`)

describe('tables and numbers in the map', () => {
  test('stand in the list with the other entries, and a table that agents may be asked about is approved alone', async () => {
    const id = await m.project(SALES)
    const map = await m.map(id)
    expect(map.entries.map((entry) => `${entry.kind}/${entry.id} ${entry.risk} ${entry.alone}`)).toEqual([
      'number/turnover high money', 'number/new-customers middle null', 'number/orders-on-time middle null', 'example/turnover-by-region middle null', 'object/customer middle access', 'object/order middle access', 'object/product middle access',
      'link/order-product low null', 'link/order-customer low null',
    ])
    expect(map.facets.kinds).toContainEqual({ value: 'number', count: 3 })
    expect((await m.map(id, '?kind=number')).total).toBe(3)
    expect(await m.entry(id, TURNOVER)).toMatchObject({ title: 'Turnover', file: TURNOVER_FILE, blocks: [], problems: [], names: [{ kind: 'object', id: 'order', title: 'Orders', state: 'draft' }] })

    const seen = await Promise.all([ORDER, ON_TIME].map((key) => m.entry(id, key)))
    const body = { entries: seen.map(({ kind, id: name, digest, revision }) => ({ kind, id: name, seen: digest!, revision })), note: '' }
    const together = await m.w.call(m.c.members.A.admin, 'POST', m.url(id, '/approvals'), body)
    expect([together.status, together.body.error?.details]).toMatchObject([409, { reason: 'some', entries: [{ kind: 'object', id: 'order', reason: 'alone' }] }])
    expect((await m.w.call(m.c.members.A.admin, 'POST', m.url(id, '/approvals'), { ...body, entries: body.entries.slice(1) })).status).toBe(200)
    expect(await m.file(id, 'ontology/numbers/orders-on-time.yaml')).toContain('state: approved')
    await m.approve(id, ORDER)
    expect(await m.file(id, ORDER_FILE)).toContain('state: approved')
  })

  test('who may see which rows is no longer approved when somebody changes it', async () => {
    const id = await m.project(SALES)
    await m.approve(id, ORDER)
    await m.save(id, [{ path: ORDER_FILE, content: (await m.file(id, ORDER_FILE))!.replace('where: region == "DE"', 'all: true') }])
    const entry = await m.entry(id, ORDER)
    expect(entry).toMatchObject({ state: 'draft', approved: { changes: [{ path: ['questions', 'rows'], before: expect.any(Array), after: expect.any(Array) }] } })
  })
})

describe('nobody approves what a database would refuse', () => {
  test('a column that does not exist, in the formula, in the conditions and in the rows of a role', async () => {
    const id = await m.project([...SALES.filter(({ path }) => path !== TURNOVER_FILE && path !== ORDER_FILE), edited(TURNOVER_FILE, 'sum(net_amount)', 'sum(net_amout)'), edited(ORDER_FILE, 'region == "DE"', 'regoin == "DE"')])
    expect(await problemsOf(id, TURNOVER)).toEqual(['formula: This table has no column "net_amout". Did you mean "net_amount"?'])
    expect(await problemsOf(id, ORDER)).toEqual(['questions.rows.0.where: This table has no column "regoin". Did you mean "region"?'])
    for (const key of [TURNOVER, ORDER]) {
      const now = await m.entry(id, key)
      expect(now.blocks).toEqual(['not_complete'])
      expect(await m.refused(id, key, { decision: 'approve', seen: now.digest!, revision: now.revision })).toMatchObject({ reason: 'not_complete', problems: now.problems })
    }
  })

  test('a formula over a column that cannot be added up', async () => {
    const id = await m.project([...SALES.filter(({ path }) => path !== TURNOVER_FILE), edited(TURNOVER_FILE, 'sum(net_amount)', 'sum(region)')])
    expect(await problemsOf(id, TURNOVER)).toEqual(['formula: "region" is no number, so it cannot be added up.'])
  })

  test('a number over an object that is not there, that agents are not asked about, or that is not finished', async () => {
    const without = SALES.filter(({ path }) => path !== ORDER_FILE)
    const id = await m.project(without)
    expect(await problemsOf(id, TURNOVER)).toEqual(['object: The map has no business object "order".'])
    const { content } = SALES.find(({ path }) => path === ORDER_FILE)!
    await m.save(id, [{ path: ORDER_FILE, content: content.replace(/questions:\n(?: .*\n)+/, '') }])
    expect((await problemsOf(id, TURNOVER))[0]).toStartWith('object: Agents are not asked about the business object "order" yet.')
    await m.save(id, [{ path: ORDER_FILE, content: 'id: order\ntitle: Orders\n' }])
    expect((await problemsOf(id, TURNOVER))[0]).toStartWith('object: Something is missing in the business object "order"')
    await m.save(id, [{ path: ORDER_FILE, content }])
    expect(await problemsOf(id, TURNOVER)).toEqual([])
    const order = await m.entry(id, ORDER)
    await m.decide(id, ORDER, { decision: 'reject', means: order.rejectMeans, note: 'Not yet.', revision: order.revision })
    expect(await problemsOf(id, TURNOVER)).toEqual(['object: The map has no business object "order".'])
  })
})

describe('an example of a right answer', () => {
  const EXAMPLE = 'example/turnover-by-region'
  const EXAMPLE_FILE = 'ontology/examples/turnover-by-region.yaml'

  test('waits like every other entry, and counts after its approval', async () => {
    const id = await m.project(SALES)
    expect((await m.map(id, '?kind=example')).entries.map((entry) => [entry.id, entry.state])).toEqual([['turnover-by-region', 'draft']])
    expect(await m.entry(id, EXAMPLE)).toMatchObject({ title: 'Turnover by region', file: EXAMPLE_FILE, risk: 'middle', alone: null, blocks: [], problems: [] })
    await m.approve(id, EXAMPLE)
    expect(await m.file(id, EXAMPLE_FILE)).toContain('state: approved')
    // another query is another decision
    await m.save(id, [{ path: EXAMPLE_FILE, content: (await m.file(id, EXAMPLE_FILE))!.replace("during('last quarter')", "during('last month')") }])
    expect(await m.entry(id, EXAMPLE)).toMatchObject({ state: 'draft', approved: { changes: [{ path: ['query'] }] } })
  })

  test('is approved by nobody when its query cannot be asked over the map as it stands', async () => {
    const id = await m.project([...SALES.filter(({ path }) => path !== EXAMPLE_FILE), edited(EXAMPLE_FILE, 'SELECT region, turnover', 'SELECT regoin, turnover')])
    expect(await problemsOf(id, EXAMPLE)).toEqual([expect.stringMatching(/^query: There is no column "regoin" in order\. Did you mean region\?/)])
    const wrong = await m.entry(id, EXAMPLE)
    expect(wrong.blocks).toEqual(['not_complete'])
    expect(await m.refused(id, EXAMPLE, { decision: 'approve', seen: wrong.digest!, revision: wrong.revision })).toMatchObject({ reason: 'not_complete', problems: wrong.problems })

    await m.save(id, [edited(EXAMPLE_FILE, 'SELECT', 'SELECT')])
    expect(await problemsOf(id, EXAMPLE)).toEqual([])
    // somebody closes the column by which it groups, and later the number is gone
    await m.save(id, [edited(ORDER_FILE, 'agents_may: [show, group]\n    examples: [DE', 'agents_may: [show]\n    examples: [DE')])
    expect(await problemsOf(id, EXAMPLE)).toEqual(['query: Nothing may be grouped by "region". It may only be shown. For one number out of all of them it may: SELECT max(turnover) FROM (SELECT order.region, turnover FROM … GROUP BY order.region), also avg, median and count(*).'])
    await m.save(id, [edited(ORDER_FILE, 'region', 'region')])
    const turnover = await m.entry(id, TURNOVER)
    await m.decide(id, TURNOVER, { decision: 'reject', means: turnover.rejectMeans, note: 'Not yet.', revision: turnover.revision })
    expect((await problemsOf(id, EXAMPLE))[0]).toStartWith('query: ')
  })

  test('finds the links between its tables, and the table of a number that it does not name', async () => {
    const query = (text: string) => edited(EXAMPLE_FILE, "SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC", text)
    const id = await m.project([...SALES.filter(({ path }) => path !== EXAMPLE_FILE), query('SELECT o.order_no, c.name FROM order o JOIN customer c ON o.customer = c.customer_no')])
    expect(await problemsOf(id, EXAMPLE)).toEqual([])
    await m.save(id, [query('SELECT o.order_no, c.name FROM order o JOIN customer c ON o.product = c.customer_no')])
    expect(await problemsOf(id, EXAMPLE)).toHaveLength(1)
    // a number brings its own table along, and only a formula beside it needs the two together
    await m.save(id, [query('SELECT turnover FROM customer')])
    expect(await problemsOf(id, EXAMPLE)).toEqual([])
    await m.save(id, [query('SELECT turnover, count(*) FROM customer')])
    expect(await problemsOf(id, EXAMPLE)).toEqual(['query: "turnover" is worked out from order, which is not in this query. Take it into FROM or JOIN.'])
    await m.save(id, [query('DROP TABLE order')])
    expect(await problemsOf(id, EXAMPLE)).toHaveLength(1)
  })
})
