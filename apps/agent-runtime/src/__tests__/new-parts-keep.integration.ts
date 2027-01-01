/**
 * Turning a part off deletes nothing (RDY-1, #2127). An area has all of them on, with something of each kind in it: what every route of the Runtime
 * makes. Then each part goes off, the program ends and starts again without it, and it goes on. No row that was there may be gone, whether the
 * part is on or off, and no table may be left out: a new part that cleans up after itself is found here.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { sealSetting } from '@nexgile/agent-runtime/area-settings'
import { addSetting, getNewestSetting, holdSettings, ROLES } from '@nexgile/agent-runtime/store'
import { AREA_FEATURES, type AreaFeature, hasFeature } from '../features.ts'
import { stopCode } from '../new-parts/stops.ts'
import type { Program, ProgramOptions } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { ROUTE_FIXTURES } from './route-fixtures.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { workerConnection } from './worker-calls.ts'

setDefaultTimeout(600_000)

let t: TestInstallation
let program: Program
let ada: TestCaller
const start = (more: ProgramOptions = {}): Promise<Program> => t.start({ connectionsIn: 'database', channels: madeUpChannels(), ...more })

/** Turns a part on as the page does, also one that needs a service which this installation has not. */
async function turnOn({ runtime: { store, settings, clock, areaSettings } }: Program, parts: readonly AreaFeature[]): Promise<void> {
  await store.inArea('finance', async (tx) => {
    for (const part of parts) {
      const name = `parts.${part}`
      const before = await getNewestSetting(tx, name)
      const row = { number: (await holdSettings(tx))!.next, name, value: true, replaces: before?.number ?? null, backTo: null, by: 'mia', approvedBy: null, at: clock.now(), reason: 'For a test' }
      await addSetting(tx, { ...row, ...sealSetting(settings.encryptionKeys, 'finance', row) })
    }
  })
  await areaSettings.look()
}
async function turnOff({ runtime: { store, clock, areaSettings, newParts, settingsDesk } }: Program, part: AreaFeature): Promise<number> {
  const stopsOf = await newParts.stops('finance')
  const stops = await store.inArea('finance', (tx) => stopsOf(tx, part, clock.now()))
  const name = `parts.${part}`
  const answer = await settingsDesk.change('finance', { name, value: false, replaces: areaSettings.stored('finance').get(name)!.row.number, by: ada.id, reason: 'For a test', knows: stops.map(stopCode) })
  if (answer.kind !== 'changed') throw new Error(`${part}: ${JSON.stringify(answer)}`)
  return stops.length
}

beforeAll(async () => {
  // the parts go on and off through the page here, and what a settings file names is locked for it
  t = await createInstallation((text) => text.replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n'), undefined, { off: 'as-written' })
  program = await start({ parts: () => [] })
  await turnOn(program, AREA_FEATURES)
  await program.stop()
  program = await start()
  ada = await addPerson(program, 'Ada', { finance: [...ROLES, 'finance-lead', 'employee'] })
  await workerConnection(program, 'finance')
})
afterAll(() => t?.drop())

/** The queues: of the engine, of what waits a moment for its number, and of what goes to a log service. They empty themselves while the program works, whether a part is on or off. */
const OF_THE_MOMENT = /^(?:agent_engine_dbos\.|agent_engine\.|public\.(?:run_news_unnumbered|unsent_events)$)/
/** Rows that say how something is at this moment, and are no record: they go when it is over, and come again. */
const WHAT_STAYS: Readonly<Record<string, string>> = {
  // a cause that nobody was told of yet. One that was told stays, and gets its end
  'public.alert_times': 'opened_at is not null',
  // the line that says a content was deleted, for the store of the contents
  'public.files': "state <> 'gone'",
  // it says that a search by meaning has no model. Where nobody searches, nothing is wrong
  'public.troubles': "code <> 'search.no_model'",
}

type Snapshot = Map<string, Set<string>>
let tables: Array<{ name: string; keys: string[] }> = []
async function rowsNow(): Promise<Snapshot> {
  if (tables.length === 0) {
    tables = (await t.owner.unsafe(`select n.nspname || '.' || c.relname as name, array_to_json(array_agg(a.attname order by a.attnum))::text as keys
      from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_index i on i.indrelid = c.oid and i.indisprimary join pg_attribute a on a.attrelid = c.oid and a.attnum = any (i.indkey)
      where c.relkind in ('r', 'p') and not c.relispartition and n.nspname not in ('pg_catalog', 'information_schema') group by 1 order by 1`) as Array<{ name: string; keys: string }>).map(({ name, keys }) => ({ name, keys: JSON.parse(keys) as string[] }))
  }
  const all: Snapshot = new Map()
  for (const { name, keys } of tables) {
    if (OF_THE_MOMENT.test(name)) continue
    // the id of a trouble is a number that says nothing to whoever reads that it is gone
    const said = name === 'public.troubles' ? [...keys, 'code'] : keys
    const rows = (await t.owner.unsafe(`select jsonb_build_array(${said.map((key) => `"${key}"`).join(', ')})::text as key from ${name.split('.').map((one) => `"${one}"`).join('.')} where ${WHAT_STAYS[name] ?? 'true'}`)) as Array<{ key: string }>
    all.set(name, new Set(rows.map(({ key }) => key)))
  }
  return all
}
const gone = (before: Snapshot, after: Snapshot): string[] => [...before].flatMap(([name, rows]) => [...rows].filter((key) => !after.get(name)!.has(key)).map((key) => `${name} ${key}`))

test('each part goes off, the program starts anew without it, and it goes on again: no row is gone', async () => {
  const failed: string[] = []
  for (const { id, method } of ROUTES) {
    if (/^(?:sign_in|new_parts|settings)\./.test(id) || id === 'events.follow' || id === 'conversations.events') continue
    // some have a word for who may not, and some need what this installation has not. What the others make is enough
    await Promise.resolve(ROUTE_FIXTURES[id]!.request(program, [...ROLES], ada)).then(({ path, body, headers }) => (method === 'DELETE' ? null : call(program, ada, method, path, body, headers))).catch(() => void failed.push(id))
  }
  // the requests also asked for things that are cleaned up, such as what an agent should forget. A start with all parts on does that
  let first = await rowsNow()
  for (let isClean = false, tries = 0; !isClean && tries < 5; tries++) {
    await program.stop()
    program = await start()
    await Bun.sleep(1_000)
    const next = await rowsNow()
    isClean = gone(first, next).length === 0
    first = next
  }
  const filled = [...first].filter(([, rows]) => rows.size > 0).length
  console.log(`[new-parts] ${[...first.values()].reduce((sum, rows) => sum + rows.size, 0)} rows in ${filled} of ${first.size} tables; no request made for ${failed.join(', ') || 'none'}`)
  expect(filled).toBeGreaterThan(60)

  const lost: Record<string, string[]> = {}
  for (const part of AREA_FEATURES) {
    const before = await rowsNow()
    expect([part, hasFeature(program.runtime.settings, 'finance', part)]).toEqual([part, true])
    await turnOff(program, part)
    expect([part, hasFeature(program.runtime.settings, 'finance', part)]).toEqual([part, false])
    // what a start cleans up, it cleans up now
    await program.stop()
    program = await start()
    const off = gone(before, await rowsNow())
    await turnOn(program, [part])
    const on = gone(before, await rowsNow())
    if (off.length + on.length > 0) lost[part] = [...new Set([...off, ...on])].slice(0, 10)
  }
  expect(lost).toEqual({})
})
