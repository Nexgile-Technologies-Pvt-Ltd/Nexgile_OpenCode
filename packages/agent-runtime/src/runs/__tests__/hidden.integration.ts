/**
 * A workflow that decides about what the area hides (SHP-3), with the real engine, tables and content checks: it decides about the true
 * value, also after a stop of the process in the middle, and no table of the database holds it.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, storedHiddenValues } from '../../content-checks/index.ts'
import type { Json } from '../../contracts/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { MemoryGateway } from '../../testing/index.ts'
import { RunsWorld } from './world.ts'

setDefaultTimeout(60_000)

const IBAN = 'DE89370400440532013000'
let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
})
afterAll(() => w?.drop())
/** What the business system was asked. */
const asked: Json[] = []
beforeEach(() => {
  asked.length = 0
  const content = createContentChecks({ values: storedHiddenValues({ store: w.t.store, keys: { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) } }), policyOf: () => DEFAULT_CONTENT_POLICY })
  w.outside.content = content.check
  w.outside.reveal = content.reveal
  w.outside.gateway = new MemoryGateway({ reads: { 'get-invoice': { run: async (input) => (asked.push(input), { invoiceId: 'A', amount: '1.00', status: 'paid' }) } } })
})

const read = (id: string) => `{ id: ${id}, title: R, kind: read, read: get-invoice, with: { invoiceId: A } }`
const waits = '{ id: money, title: M, kind: wait, event: paid, key: "${input.invoiceId}", deadline: 2d, output: { type: object, properties: { amount: { type: string } } } }'
const PAYS = `- { id: is, title: I, kind: choose, branches: [{ id: german, title: G, when: "starts_with(\${input.invoiceId}, \\"DE\\")", steps: [${read('here')}, ${waits}] }], otherwise: { title: N, steps: [${read('abroad')}] } }
- { id: last, title: L, kind: read, read: get-invoice, with: { invoiceId: B }, when: "len(\${input.invoiceId}) == 22" }`

/** Every place in the database, of the program and of its engine, that holds this text, also inside of bytes. */
async function placesWith(text: string): Promise<string[]> {
  const tables = (await w.sql`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%' order by 1, 2`) as Array<{ schema: string; name: string }>
  expect(tables.length).toBeGreaterThan(40)
  const found: string[] = []
  for (const { schema, name } of tables) {
    const [{ n }] = (await w.sql.unsafe(`select count(*)::int as n from "${schema}"."${name}" x where position($1 in to_jsonb(x)::text) > 0 or position($2 in to_jsonb(x)::text) > 0`, [text, Buffer.from(text).toString('hex')])) as [{ n: number }]
    if (n > 0) found.push(name)
  }
  return found
}
/** Until the run is over, or waits for its event. */
const comes = (runId: string) => w.until(async () => (await w.engine.result(runId)) !== null || (await w.states(runId)).money === 'waiting', `${runId} to wait`)

test('it decides about the true value, hears its event by the true key, and no table holds the value', async () => {
  const runId = await w.start(flow(PAYS), { invoiceId: IBAN }, { isLookedAt: true })
  await comes(runId)
  const [row] = (await w.sql`select key from event_waits where run_id = ${runId}`) as Array<{ key: string }>
  expect(row!.key).toMatch(/^sha256:[0-9a-f]{64}$/)
  expect(await placesWith(IBAN)).toEqual([])
  const event = { areaId: 'finance', event: 'paid', key: IBAN, value: { amount: '1.00' }, eventId: 'e-1' }
  expect(await w.waits.tell({ ...event, key: IBAN.toLowerCase() })).toBe(0)
  expect(await w.waits.tell(event)).toBe(1)
  expect((await w.over(runId)).result).toBe('done')
  expect(await w.states(runId)).toEqual({ is: 'done', here: 'done', money: 'done', last: 'done' })
  expect(asked).toEqual([{ invoiceId: 'A' }, { invoiceId: 'B' }])
  expect(await placesWith(IBAN)).toEqual([])
  expect(JSON.stringify((await w.row(runId)).input)).toMatch(/\[iban 1 \w+\]/)
  // the search sees a value that is there
  expect(await placesWith(runId)).toEqual(expect.arrayContaining(['runs', 'run_events', 'steps']))
})

test('an account of another country goes the other way', async () => {
  const runId = await w.start(flow(PAYS), { invoiceId: 'FR1420041010050500013M02606' }, { isLookedAt: true })
  expect((await w.over(runId)).result).toBe('done')
  expect(await w.states(runId)).toEqual({ is: 'done', abroad: 'done', last: 'skipped' })
})

test('the process stops again and again: the same steps, each once', async () => {
  const runId = await w.start(flow(PAYS), { invoiceId: IBAN }, { isLookedAt: true })
  let isTold = false
  for (let round = 0; (await w.engine.result(runId)) === null; round++) {
    if (round < 12) await w.restart()
    await Bun.sleep(round * 5)
    if (!isTold && (await w.states(runId)).money === 'waiting') isTold = (await w.waits.tell({ areaId: 'finance', event: 'paid', key: IBAN, value: { amount: '1.00' }, eventId: 'e-2' })) === 1
  }
  expect((await w.over(runId)).result).toBe('done')
  expect(await w.states(runId)).toEqual({ is: 'done', here: 'done', money: 'done', last: 'done' })
  const names = ((await w.sql`select step_key from agent_engine.steps where run_id = ${runId}`) as Array<{ step_key: string }>).map(({ step_key }) => step_key)
  expect(names.filter((name) => name.includes('@branch-') || name.includes('@when'))).toEqual(['is@branch-1', 'last@when'])
  expect(await placesWith(IBAN)).toEqual([])
})

test('a run from before this goes on as it began, and its wait with a plain key still hears the event', async () => {
  const runId = await w.start(flow(PAYS), { invoiceId: IBAN }, { isLookedAt: true, program: 'workflow@1' })
  expect((await w.over(runId)).result).toBe('done')
  expect(await w.states(runId)).toEqual({ is: 'done', abroad: 'done', last: 'skipped' })

  const plain = await w.start(flow(`- ${waits}`), { invoiceId: 'R-7' })
  await comes(plain)
  expect([...(await w.sql`select key from event_waits where run_id = ${plain}`)]).toMatchObject([{ key: 'R-7' }])
  expect(await w.waits.tell({ areaId: 'finance', event: 'paid', key: 'R-7', value: { amount: '1.00' }, eventId: 'e-3' })).toBe(1)
  expect((await w.over(plain)).result).toBe('done')
})
