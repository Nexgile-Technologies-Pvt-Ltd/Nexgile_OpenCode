/** What a Runtime tells Studio of the databases of its areas (CMP-3), with a made-up Studio and made-up databases: only of areas that allow it, all of them each time, and the tables that Studio asks for. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { STUDIO_LINK_SOURCE_LIMITS as L, type StudioLinkSource, type StudioLinkSourceTable } from '@nexgile/agent-spec/studio-link'
import { leaveStudio, pairRuntime, StudioLink, tablesToTell } from '../index.ts'
import type { SourceTables } from '../sources.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { MadeUpStudio } from '../testing/index.ts'

const MINUTE = 60_000
const address = 'https://studio.example.com'
const keys = { current: 'test', keys: new Map([['test', new Uint8Array(32).fill(7)]]) }

let t: TestStore
let clock: ManualClock
let studio: MadeUpStudio
let areas: string[]
let states: Record<string, StudioLinkSource['state']>
let inside: Record<string, () => Promise<SourceTables | null>>
let errors: unknown[]
let read: string[]
beforeAll(async () => { t = await createTestStore({ connections: 5 }) })
afterAll(async () => { await t?.drop() })
beforeEach(async () => {
  clock = new ManualClock('2027-01-01T08:00:00.000Z')
  studio = new MadeUpStudio(clock)
  ;[areas, states, inside, errors, read] = [['finance'], { erp: 'ready' }, {}, [], []]
  await pair()
})

let codes = 0
/** As an operator does it: another pairing takes the place of the one before. */
async function pair(): Promise<void> {
  await leaveStudio(t.store)
  const code = `${String(1000 + ++codes)}-CCCC-DDDD-EEEE`
  studio.codes.set(code, 'Acme GmbH')
  await pairRuntime({ store: t.store, clock, keys, fetch: studio.fetch, address }, { code, version: '1.2.3', by: 'sam' })
}
const link = (): StudioLink =>
  new StudioLink({
    store: t.store, clock, keys, address, fetch: studio.fetch, version: '1.2.3', areas: [{ id: 'finance', forTests: false }, { id: 'sales', forTests: false }], takes: ['releases'], agentsOf: async () => [],
    health: async () => ({ ready: true, parts: [] }), say: () => {}, onError: (err) => { errors.push(err) },
    sources: {
      areas: () => areas,
      of: async (area, secret) => Object.entries(states).map(([name, state]) => ({ name: `${name}-${area}`, system: 'postgresql', state, marks: { exact: secret ? [`e-${name}-${secret[0]}`] : [], short: [], isOnlyHere: false } })),
      tables: async (area, connection) => { read.push(connection); return inside[connection] ? inside[connection]() : { tables: [table(area)], isCut: false } },
    },
  })
const table = (name: string, more: Partial<StudioLinkSourceTable> = {}): StudioLinkSourceTable => ({ schema: 'public', name, kind: 'table', about: null, rows: null, columns: [], primaryKey: null, references: null, ...more })
const messages = (path = '/sources') => studio.seen.filter(({ url }) => url.endsWith(path)).map(({ body }) => JSON.parse(body))
const last = () => [...studio.sources.values()].at(-1)
const until = async (holds: () => boolean) => { for (let i = 0; i < 200 && !holds(); i++) await Bun.sleep(5); expect(holds()).toBe(true) }

test('an area that does not allow it is not in any message, and where none does nothing is said at all', async () => {
  areas = []
  const runtime = link()
  await runtime.tellSources()
  await runtime.tellNow()
  expect([messages(), [...studio.areasNow.values()][0]!.areas.map(({ id, sources }) => [id, sources])]).toEqual([[], [['finance', false], ['sales', false]]])
  areas = ['sales']
  await runtime.tellSources()
  expect(last()).toEqual({ secret: 'first', areas: [{ id: 'sales', sources: [{ name: 'erp-sales', system: 'postgresql', state: 'ready', marks: { exact: ['e-erp-7'], short: [], isOnlyHere: false } }] }] })
  // without the secret its marks were empty
  expect(messages().map(({ secret, areas: [one] }) => [secret, one.sources[0].marks.exact])).toEqual([[null, []], ['first', ['e-erp-7']]])
  // it is taken back: Studio hears that nobody tells any more
  areas = []
  await runtime.tellSources()
  expect(last()).toEqual({ secret: 'first', areas: [] })
})

test('is said again when something changed, and else after five minutes', async () => {
  const runtime = link()
  await runtime.tellSources()
  const first = messages().length
  for (let i = 0; i < 10; i++) await runtime.tellSources()
  expect(messages().length).toBe(first)
  states.erp = 'failing'
  await runtime.tellSources()
  expect([messages().length, last()?.areas[0]?.sources[0]?.state]).toEqual([first + 1, 'failing'])
  await clock.advance(5 * MINUTE)
  await runtime.tellSources()
  expect(messages().length).toBe(first + 2)
})

test('another secret, as of an organisation that came back from a backup, and another pairing: the marks are made anew', async () => {
  const runtime = link()
  await runtime.tellSources()
  studio.sourcesSecret = { id: 'second', key: Buffer.alloc(32, 9).toString('base64url') }
  await clock.advance(5 * MINUTE)
  await runtime.tellSources()
  expect(last()?.areas[0]?.sources[0]?.marks.exact).toEqual(['e-erp-9'])
  await pair()
  await runtime.tellSources()
  // the marks of the one before did not go to the new one
  expect(messages().at(-2)).toMatchObject({ secret: null, areas: [{ sources: [{ marks: { exact: [] } }] }] })
  expect([studio.sources.size, last()?.secret]).toEqual([2, 'second'])
})

test('a Studio that gives a new secret each time is not asked without end', async () => {
  studio.does = (seen) => (seen.url.endsWith('/sources') ? Response.json({ secret: { id: crypto.randomUUID(), key: Buffer.alloc(32, 1).toString('base64url') } }) : null)
  await link().tellSources()
  expect(messages().length).toBe(2)
})

test('the tables that Studio asks for come in pages, each database once in ten minutes, whatever Studio says', async () => {
  inside['erp-finance'] = async () => ({ tables: Array.from({ length: 450 }, (_, i) => table(`t${i}`, { columns: [{ name: 'id', type: 'int', about: null }] })), isCut: false })
  studio.wantsTables = [{ area: 'finance', connection: 'erp-finance' }]
  const runtime = link()
  await runtime.tellSources()
  await until(() => studio.sourceTables.size === 1)
  expect([messages('/source-tables').map(({ from, of, tables }) => [from, of, tables.length]), studio.sourceTables.get('finance erp-finance')!.tables.length]).toEqual([[[0, 450, 200], [200, 450, 200], [400, 450, 50]], 450])
  for (let i = 0; i < 6; i++) { states.other = i % 2 ? 'ready' : 'failing'; await runtime.tellSources(); await Bun.sleep(2) }
  expect(read).toEqual(['erp-finance'])
  await clock.advance(11 * MINUTE)
  await runtime.tellSources()
  await until(() => read.length === 2)
  // nothing changed: one page said so
  await until(() => messages('/source-tables').length === 4)
})

test('a page is never larger than a message may be, also with a table of a thousand columns with long words', async () => {
  const wide = table('wide', { columns: Array.from({ length: 1_000 }, (_, i) => ({ name: `c${i}`.padEnd(200, '名'), type: 'text', about: 'ä'.repeat(300) })) })
  inside['erp-finance'] = async () => ({ tables: Array.from({ length: 6 }, (_, i) => ({ ...wide, name: `wide${i}` })), isCut: false })
  studio.wantsTables = [{ area: 'finance', connection: 'erp-finance' }]
  await link().tellSources()
  await until(() => studio.sourceTables.size === 1)
  const sizes = studio.seen.filter(({ url }) => url.endsWith('/source-tables')).map(({ body }) => Buffer.byteLength(body))
  expect([Math.max(...sizes) < L.tablesBytes, sizes.length]).toEqual([true, 6])
})

test('a database that takes long or says nothing holds nobody up; one of an area that stopped telling meanwhile goes nowhere', async () => {
  let goOn = (): void => {}
  inside['slow-finance'] = () => new Promise((done) => { goOn = () => done({ tables: [table('late')], isCut: false }) })
  inside['silent-finance'] = async () => null
  Object.assign(states, { slow: 'ready', silent: 'ready' })
  studio.wantsTables = ['slow-finance', 'silent-finance', 'erp-finance'].map((connection) => ({ area: 'finance', connection }))
  const runtime = link()
  await runtime.tellSources()
  await until(() => read.length === 1)
  states.erp = 'failing'
  await runtime.tellSources()
  expect(last()?.areas[0]?.sources.map(({ state }) => state)).toEqual(['failing', 'ready', 'ready'])
  areas = []
  goOn()
  await Bun.sleep(20)
  expect([read, [...studio.sourceTables.keys()], errors]).toEqual([['slow-finance'], [], []])
})

test('an older Studio is asked again after an hour; one that is away hears it when it is back; a fault of the platform is no fault here', async () => {
  studio.knowsSources = false
  const runtime = link()
  await runtime.tellSources()
  await runtime.tellSources()
  expect(messages().length).toBe(1)
  studio.knowsSources = true
  await clock.advance(61 * MINUTE)
  await runtime.tellSources()
  expect(last()?.areas.length).toBe(1)
  states.erp = 'paused'
  for (const does of ['away', 503] as const) {
    studio.does = does
    await expect(runtime.tellSources()).rejects.toThrow()
  }
  studio.does = 'work'
  await runtime.tellSources()
  expect(last()?.areas[0]?.sources[0]?.state).toBe('paused')
})

test('more databases than a message holds: the first ones of them, and the message is right', async () => {
  states = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`db${i}`, 'ready' as const]))
  areas = ['finance', 'sales']
  await link().tellSources()
  expect(last()?.areas.map(({ id, sources }) => [id, sources.length])).toEqual([['finance', 400], ['sales', 100]])
})

test('what a database says is made to fit: odd names, a name twice, numbers that are none, and what is too long', () => {
  const raw = (name: string, more = {}) => ({ schema: 'public', name, kind: 'table' as const, about: null, rows: 1, columns: [], primaryKey: ['id'], references: [], ...more })
  const { tables, isCut } = tablesToTell({
    hasKeys: true, isCut: false,
    tables: [
      raw('a\0b'), raw(''), raw('x'.repeat(301)), raw('ok', { rows: 2.6, about: ` ${'w'.repeat(3_000)}` }), raw('twice', { rows: 1 }), raw('twice', { rows: 2 }), raw('none', { rows: Number.NaN, about: '  ' }), raw('less', { rows: -1 }),
      raw('"; drop table x; --', { columns: [{ name: 'y'.repeat(400), type: 'int', about: null }, { name: 'ok', type: 'z'.repeat(400), about: 'a\0b' }], primaryKey: ['k'.repeat(400)], references: [{ columns: [], to: { schema: 'a', name: 'b' }, toColumns: [] }, { columns: ['c'], to: { schema: 'public', name: 'ok' }, toColumns: ['id'] }] }),
    ],
  })
  expect(tables.map(({ name, rows }) => [name, rows])).toEqual([['ok', 3], ['twice', 2], ['none', null], ['less', null], ['"; drop table x; --', 1]])
  expect([isCut, tables[0]!.about!.length, tables[2]!.about]).toEqual([false, L.aboutChars, null])
  expect(tables[4]).toMatchObject({ primaryKey: null, references: [{ columns: ['c'] }], columns: [{ name: 'ok', about: 'ab' }] })
  expect(tables[4]!.columns[0]!.type.length).toBe(L.nameChars)
  const many = tablesToTell({ hasKeys: false, isCut: false, tables: Array.from({ length: L.tables + 1 }, (_, i) => raw(`t${i}`)) })
  expect([many.tables.length, many.isCut, many.tables[0]!.primaryKey, many.tables[0]!.references]).toEqual([L.tables, true, null, null])
})
