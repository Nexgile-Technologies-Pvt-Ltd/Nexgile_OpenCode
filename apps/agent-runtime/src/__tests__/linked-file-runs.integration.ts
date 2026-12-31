/**
 * Runs whose file stays in the system in which it lies (STP-7), in the running program: what a step reads of it is what it would read of a file that is here,
 * a run waits while the system is away or while a person holds the connection back, and a file that changed over there gives nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { excelFile } from '@nexgile/file-readers/testing/excel-file'
import { type FakeLargeFiles, ofBytes, startFakeLargeFiles } from '../../../../infra/dev/fake-large-files.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, NOBODY, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/bulk-order')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const AREA = '/api/v1/areas/finance'
const MB = 1024 ** 2

let t: TestInstallation
let program: Program
let away: FakeLargeFiles
let [olga, shop] = [NOBODY, NOBODY] as TestCaller[]

beforeAll(async () => {
  away = startFakeLargeFiles()
  // a file of more than one megabyte is a large one here
  t = await createInstallation((text) => text.replace('    timeZone: Europe/Berlin\n', `    timeZone: Europe/Berlin
    features: [files]
    fileSizes: { file: 1 }
    linkPlaces: { orders: { title: "Store · Orders", connection: store, below: orders } }
    connections:
      store: { kind: http, settings: { url: "${away.url}", sign_in: bearer }, secret: { env: STORE_KEY } }
`))
  program = await t.start({ env: { ...t.env, STORE_KEY: away.key.replace('Bearer ', '') } })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  shop = await addKey(program, 'finance', 'builder')
  const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId: await installedRelease(program, { files }), actor: { kind: 'person', id: 'test' }, reason: 'It is tested' })
  if (result.kind === 'refused') throw new Error(result.message)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await away?.stop()
})
beforeEach(() => away.fail([]))

/** With pictures in it that no reader of rows needs, and that make it larger than this area takes. */
const picture = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(49_152))).toString('base64')
const order = (pieces: number): Uint8Array => excelFile({
  sheets: [
    { name: 'Order', rows: [['Part number', 'Pieces', 'Needed by', 'Remark'], ['P-20', pieces]] },
    { name: 'Agreed', rows: [[null, 'Agreed'], [null, 'Price, net'], ['P-20', 12.5]] },
  ],
  files: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`xl/media/image${i}.png`, picture()])),
})
const lay = (name: string, pieces: number): void => void away.files.set(`orders/${name}`, ofBytes(order(pieces)))
const linked = async (path: string): Promise<string> => {
  const { status, body } = await call(program, shop, 'POST', `${AREA}/files/links`, { place: 'orders', path })
  expect([status, body.error, body.linked?.stays]).toEqual([201, undefined, true])
  return body.id
}
const start = async (file: string): Promise<string> => {
  const { status, body } = await call(program, shop, 'POST', `${AREA}/workflows/take-order/runs`, { input: { number: crypto.randomUUID(), file } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
const stateOf = async (run: string): Promise<string> => (await call(program, olga, 'GET', `${AREA}/runs/${run}`)).body.state
/** What it gives, or why it gives nothing. */
async function ended(run: string): Promise<{ state: string; lines: unknown; problem: string | null }> {
  await until(`the end of ${run}`, async () => ['done', 'failed'].includes(await stateOf(run)), 60_000)
  const events = ((await call(program, olga, 'GET', `${AREA}/runs/${run}/events`)).body.events as Array<{ event: Record<string, any> }>).map(({ event }) => event)
  return { state: await stateOf(run), lines: events.find(({ type }) => type === 'run.finished')?.output?.lines ?? null, problem: events.find(({ type }) => type === 'step.finished')?.problem?.message ?? null }
}

describe('a run with a file that stays where it is', () => {
  test('gives the rows as of every other file, and only what the step needs came over the line', async () => {
    lay('order.xlsx', 3)
    const before = away.bytesSent()
    const run = await start(await linked('order.xlsx'))
    expect(await ended(run)).toEqual({ state: 'done', problem: null, lines: [{ part: 'P-20', pieces: 3, price: '12.5', total: '37.5' }] })
    expect(away.bytesSent() - before).toBeLessThan(MB)
    expect(away.files.get('orders/order.xlsx')!.size).toBeGreaterThan(2 * MB)
  })

  test('a store that gives no answer for a while is no matter: the run waits, and goes on by itself', async () => {
    lay('breaks.xlsx', 4)
    const file = await linked('breaks.xlsx')
    const asked = away.asked.length
    away.fail(Array(12).fill(500))
    const run = await start(file)
    await until('the store was asked', async () => away.asked.length > asked)
    expect(await stateOf(run)).toBe('running')
    expect(await ended(run)).toMatchObject({ state: 'done', lines: [{ pieces: 4, total: '50.0' }] })
  })

  test('a person holds the connection back: nothing is read, the run waits, and goes on by itself', async () => {
    lay('held.xlsx', 5)
    const file = await linked('held.xlsx')
    const stop = await call(program, olga, 'POST', `${AREA}/stops`, { covers: 'connection', id: 'store', form: 'pause', reason: 'We look into it' })
    expect(stop.status).toBe(201)
    const asked = away.asked.length
    const run = await start(file)
    // longer than a step asks by itself, so it has given its worker back at least once
    await Bun.sleep(7_000)
    expect(['done', 'failed']).not.toContain(await stateOf(run))
    expect(away.asked).toHaveLength(asked)
    expect((await call(program, olga, 'DELETE', `${AREA}/stops/${stop.body.stop.stopId}`, { reason: 'All is well' })).status).toBe(204)
    expect(await ended(run)).toMatchObject({ state: 'done', problem: null, lines: [{ pieces: 5, total: '62.5' }] })
  })

  test('another file lies there by now: the step ends and says so, and takes no row of the new one', async () => {
    lay('changed.xlsx', 6)
    const file = await linked('changed.xlsx')
    lay('changed.xlsx', 600)
    const { state, lines, problem } = await ended(await start(file))
    expect([state, lines]).toEqual(['failed', null])
    expect(problem).toContain('another')
  })
})
