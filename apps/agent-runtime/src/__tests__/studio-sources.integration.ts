/** When a database counts as there, for Studio's list of sources (CMP-3): with a real store and made-up answers of the databases. The whole way is in apps/platform-api/src/company-map/sources/__tests__/real-runtime.integration.ts. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { createTestStore, type TestStore } from '@nexgile/agent-runtime/store/testing'
import { ManualClock } from '@nexgile/agent-runtime/testing'
import { createStudioSources, type StudioSourcesOptions } from '../studio-sources.ts'

const MINUTE = 60_000
const SECRET = new Uint8Array(32).fill(3)
type Answer = { ok: true } | { ok: false; code: string } | null

let t: TestStore
let owner: SQL
let clock: ManualClock
let allows: string[]
let answers: Record<string, () => Promise<Answer>>
let asked: string[]
let stopped: Set<string>
let contents: StudioSourcesOptions['connectors']['contentsOfDatabase']
beforeAll(async () => {
  t = await createTestStore({ connections: 5 })
  owner = new SQL(t.ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.end()
  await t?.drop()
})
beforeEach(async () => {
  clock = new ManualClock('2027-01-04T08:00:00.000Z')
  ;[allows, answers, asked, stopped] = [['finance'], {}, [], new Set()]
  contents = async () => ({ tables: [], isCut: false, hasKeys: true })
  await owner`delete from connection_tests`
  await owner`delete from connections`
})

async function add(name: string, more: object = {}, kind = 'sql', area = 'finance'): Promise<void> {
  const settings = { system: 'postgresql', host: `${name}.hidden.test`, database: 'erp', user: 'hidden_reader', ...more }
  await owner`insert into connections (area_id, name, kind, settings, changed_by, changed_at) values (${area}, ${name}, ${kind}, ${JSON.stringify(settings)}::text::json, 'ada', ${clock.now()})
    on conflict (area_id, name) do update set settings = excluded.settings, changed_at = excluded.changed_at, paused_at = null`
}
const tested = (name: string, ok: boolean) => owner`
  insert into connection_tests (area_id, connection, tested_what, is_ok, result, tested_by, tested_at, looks) values ('finance', ${name}, 'x', ${ok}, ${JSON.stringify({ ok, words: 'hidden words' })}::text::json, 'ada', ${clock.now()}, 0)
  on conflict (area_id, connection) do update set is_ok = excluded.is_ok, result = excluded.result, tested_at = excluded.tested_at`
const made = (by: StudioSourcesOptions['clock'] = clock) => createStudioSources({
  settings: { areas: [{ id: 'finance' }, { id: 'sales' }] as StudioSourcesOptions['settings']['areas'] }, areaSettings: { of: ((area: string) => allows.includes(area)) as unknown as StudioSourcesOptions['areaSettings']['of'] }, store: t.store, clock: by, log: { info: () => {} },
  connectors: { databaseAnswers: async (_area, name) => { asked.push(name); return (answers[name] ?? (async () => ({ ok: true })))() }, contentsOfDatabase: (...all) => contents(...all) },
  stops: { covering: async ({ connection }) => (stopped.has(connection!) ? ({ id: 'stop' } as never) : null) },
})
type Sources = ReturnType<typeof made>
const never = new AbortController().signal
/** What is told now, and then what was asked meanwhile is done. */
async function look(sources: Sources, area = 'finance'): Promise<Record<string, string>> {
  const told = await sources.of(area, SECRET, never)
  await Bun.sleep(1)
  return Object.fromEntries(told.map(({ name, state }) => [name, state]))
}

test('only areas that allow it, and only databases: with their marks, and without an address or an account', async () => {
  await add('erp')
  await add('mail', { url: 'https://mail.hidden.test' }, 'http')
  await add('broken', { port: 'no number' })
  const sources = made()
  expect(sources.areas()).toEqual(['finance'])
  const [one, ...others] = await sources.of('finance', SECRET, never)
  expect([others, one]).toEqual([[], { name: 'erp', system: 'postgresql', state: 'checking', atOnce: 5, marks: { exact: [expect.any(String)], short: [expect.any(String)], isOnlyHere: false } }])
  expect(JSON.stringify(one)).not.toMatch(/hidden|5432/)
  expect((await sources.of('finance', null, never))[0]!.marks).toEqual({ exact: [], short: [], isOnlyHere: false })
  allows = []
  expect(sources.areas()).toEqual([])
})

test('a database is asked each 30 seconds, and what it said holds until the next time', async () => {
  await add('erp')
  const sources = made()
  expect(await look(sources)).toEqual({ erp: 'checking' })
  expect(await look(sources)).toEqual({ erp: 'ready' })
  answers.erp = async () => ({ ok: false, code: 'unreachable' })
  await clock.advance(29_000)
  expect([await look(sources), asked.length]).toEqual([{ erp: 'ready' }, 1])
  await clock.advance(1_000)
  await look(sources)
  expect([await look(sources), asked.length]).toEqual([{ erp: 'failing' }, 2])
  // and back
  delete answers.erp
  await clock.advance(30_000)
  await look(sources)
  expect(await look(sources)).toEqual({ erp: 'ready' })
})

test('one that refused the account is asked again after a quarter of an hour, or when somebody has tried it with success, or when its settings changed', async () => {
  await add('erp')
  answers.erp = async () => ({ ok: false, code: 'no_login' })
  const sources = made()
  await look(sources)
  for (let i = 0; i < 28; i++) { await clock.advance(MINUTE / 2); expect(await look(sources)).toEqual({ erp: 'failing' }) }
  expect(asked.length).toBe(1)
  await clock.advance(MINUTE)
  await look(sources)
  expect(asked.length).toBe(2)
  // an administrator has repaired the password there, and tried it
  delete answers.erp
  await clock.advance(MINUTE)
  await tested('erp', true)
  expect(await look(sources)).toEqual({ erp: 'ready' })
  await clock.advance(MINUTE)
  await look(sources)
  expect(asked.length).toBe(3)
  answers.erp = async () => ({ ok: false, code: 'no_login' })
  await clock.advance(MINUTE)
  await look(sources)
  await add('erp', { user: 'another' })
  expect(await look(sources)).toEqual({ erp: 'checking' })
  expect(asked.length).toBe(5)
})

test('a warehouse is not woken up: what its last test found holds', async () => {
  await add('lake')
  answers.lake = async () => null
  const sources = made()
  await look(sources)
  expect(await look(sources)).toEqual({ lake: 'checking' })
  for (const ok of [true, false]) {
    await clock.advance(MINUTE)
    await tested('lake', ok)
    expect(await look(sources)).toEqual({ lake: ok ? 'ready' : 'failing' })
    expect(await look(sources)).toEqual({ lake: ok ? 'ready' : 'failing' })
  }
})

test('one that somebody stopped is not asked; when it goes on it is looked at anew', async () => {
  await add('erp')
  await add('crm')
  const sources = made()
  await look(sources)
  stopped.add('erp')
  await owner`update connections set paused_at = now() where name = 'crm'`
  await clock.advance(MINUTE)
  expect([await look(sources), asked.length]).toEqual([{ crm: 'paused', erp: 'paused' }, 2])
  expect(await sources.tables('finance', 'erp', never)).toBeNull()
  stopped.clear()
  await owner`update connections set paused_at = null`
  expect(await look(sources)).toEqual({ crm: 'checking', erp: 'checking' })
  expect(await look(sources)).toEqual({ crm: 'ready', erp: 'ready' })
})

test('twenty databases that do not answer hold nobody up, and not more than ten are asked at once', async () => {
  let goOn = (): void => {}
  const silent = new Promise<Answer>((done) => { goOn = () => done({ ok: false, code: 'timeout' }) })
  for (let i = 0; i < 20; i++) { await add(`db${i}`); answers[`db${i}`] = () => silent }
  const sources = made()
  const began = performance.now()
  for (let i = 0; i < 3; i++) await look(sources)
  expect([asked.length, performance.now() - began < 1_000]).toEqual([10, true])
  goOn()
  await Bun.sleep(1)
  await look(sources)
  expect([asked.length, Object.values(await look(sources)).every((state) => state === 'failing')]).toEqual([20, true])
})

test('the clock of the machine was set back: they are asked all the same', async () => {
  await add('erp')
  let now = Date.parse('2027-01-04T08:00:00.000Z')
  const sources = made({ now: () => new Date(now) })
  await look(sources)
  now -= 24 * 60 * MINUTE
  await look(sources)
  expect([asked.length, await look(sources)]).toEqual([2, { erp: 'ready' }])
})

test('its tables: what it says now, or nothing when it does not answer, and a fault of the program is one', async () => {
  await add('erp')
  const sources = made()
  await look(sources)
  contents = async () => ({ hasKeys: true, isCut: false, tables: [{ schema: 'public', name: 'orders', kind: 'table', about: null, rows: 3, columns: [{ name: 'id', type: 'int', about: null }], primaryKey: ['id'], references: [] }] as never })
  expect(await sources.tables('finance', 'erp', never)).toEqual({ isCut: false, tables: [{ schema: 'public', name: 'orders', kind: 'table', about: null, rows: 3, columns: [{ name: 'id', type: 'int', about: null }], primaryKey: ['id'], references: [] }] })
  contents = async () => { throw new SqlFailure('not_sent', 'unreachable', 'hidden words') }
  expect(await sources.tables('finance', 'erp', never)).toBeNull()
  expect((await sources.of('finance', SECRET, never))[0]!.state).toBe('failing')
  contents = async () => { throw new TypeError('a fault') }
  await expect(sources.tables('finance', 'erp', never)).rejects.toThrow('a fault')
})
