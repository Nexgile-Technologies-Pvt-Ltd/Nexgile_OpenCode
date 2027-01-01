/**
 * A trip to four customers with Google Maps (APP-1), through a whole program with the made-up Google Maps: an agent finds out which of five towns is
 * meant, puts the customers into the best order with the traffic of that day, and draws the map. After the run the answers of Google are gone from the
 * record, as its terms want it, and what the agent wrote, the numbers of the places and all other systems stay.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packageOf } from '@nexgile/agent-runtime/triggers/testing'
import { DEV_GOOGLE_MAPS, googleMapsKey, idOfPlace } from '../../../../infra/dev/fake-apps.ts'
import { dataIn, type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { AccountsWorld } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { agent, agentWorkflow, type Decided, entry, filesOfOffice } from './google-office.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const MAPS = 'google-maps'
const maps = (id: string, more: Omit<Decided, 'app' | 'values'>) => entry(id, { app: MAPS, values: {}, ...more })
const [path, trip] = agentWorkflow('trip', 'planner', { customers: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 200 } } })
const FILES = filesOfOffice(
  { [MAPS]: { kind: 'app', app: MAPS, title: 'Google Maps', access: 'itself' } },
  maps('address', { action: 'find-address', title: 'Where an address is' }),
  maps('shop', { action: 'read-place', title: 'One place' }),
  maps('way', { action: 'find-way', title: 'A way over stops' }),
  maps('map', { action: 'make-map-picture', title: 'A picture of a map' }),
  agent('planner', ['read:address', 'read:shop', 'read:way', 'read:map'], { customers: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 200 } } }),
  [path, JSON.stringify({
    ...JSON.parse(trip), output: { did: '${steps.work.output.did}' },
    steps: [{ id: 'office', title: 'Where we start', kind: 'read', read: 'address', with: { address: 'Hafenstraße 4, 50676 Köln' } }, ...JSON.parse(trip).steps],
  })],
  ['tests/comes-back.yaml', JSON.stringify({ id: 'comes-back', title: 'A trip is planned', workflow: 'trip', input: { case: 'one', customers: [] }, must: true, expect: { state: 'done' } })],
)

let world: AccountsWorld
let model: ScriptedModelServer
let otto: TestBrowser
let script: Script
const heard: any[] = []
const answerOf = (text: string): any => dataIn(text)

beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => script(asked)
  world = await AccountsWorld.open((_, apps) => `      ${MAPS}: ${JSON.stringify({ kind: 'app', settings: { app: MAPS, sign_in: 'key', fields: { project: DEV_GOOGLE_MAPS.project }, made_up: apps.url }, secret: { env: 'MAPS_KEY' }, test: true })}`, { MAPS_KEY: googleMapsKey() }, `models:
  exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`, 'features: [connections, files, runs, flows]')
  const olivia = (await world.openAs('olivia', '/sign-in')).browser
  otto = (await world.openAs('otto', '/sign-in')).browser
  const release = await installedRelease(world.program, { files: packageOf(FILES) })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const who of ['agent/orders/planner', 'workflow/orders/trip']) expect((await world.ask(olivia, 'PUT', `${AREA}/identities/${who}`, { sponsor, until: day, connections: { [MAPS]: MAPS } })).status).toBe(200)
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

async function run(input: object): Promise<any> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/trip/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  let now: any
  await until('the run is over', async () => ['done', 'failed'].includes((now = (await world.ask(otto, 'GET', `${AREA}/runs/${body.runId}`)).body).state), 20_000)
  expect([now.state, now.error]).toEqual(['done', null])
  return now
}
const eventsOf = async (id: string): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=200`)).body.events
/** The first Thursday of July next year, ten past eight in Köln: still to come whenever this runs, and in the summer, so its hour is known. */
const THURSDAY = ((first) => `${new Date(first + ((11 - new Date(first).getUTCDay()) % 7) * 86_400_000).toISOString().slice(0, 10)}T08:10:00+02:00`)(Date.UTC(new Date().getUTCFullYear() + 1, 6, 1))
const OFFICE = 'Hafenstraße 4, 50676 Köln'
const CUSTOMERS = ['Hauptstraße 5', 'Kölner Straße 8, Düsseldorf', 'Industriestraße 12, Siegburg', 'Ehrenstraße 41, Köln']

test('a trip to four customers in the best order with the traffic of the day, and after it nothing of Google stays but the numbers of the places', async () => {
  script = ({ answers }): ReturnType<Script> => {
    if (answers.length < CUSTOMERS.length) return { tool: 'address', input: { address: CUSTOMERS[answers.length]! } }
    heard.splice(0, heard.length, ...answers.map(answerOf))
    // the street is in five towns: the agent takes the one in the town of the customer
    const stops = heard.slice(0, CUSTOMERS.length).map((found: any[]) => found.find(({ town }) => found.length === 1 || town === 'Bonn'))
    if (answers.length === CUSTOMERS.length) return { tool: 'way', input: { from: OFFICE, to: OFFICE, over: stops.map(({ address }) => address), bestOrder: true, stay: 45, leaveAt: THURSDAY } }
    const way = heard[CUSTOMERS.length]
    if (answers.length === CUSTOMERS.length + 1) return { tool: 'map', input: { places: [OFFICE, ...stops.map(({ address }) => address)], line: way.line } }
    return { says: { did: way.legs.slice(0, -1).map(({ to, arrivesAt, link }: any, at: number) => `${at + 1}. [${to}](${link}), there at ${arrivesAt}`).join('\n') } }
  }
  const trip = await run({ case: 'trip', customers: CUSTOMERS })
  const [five, ...others] = heard
  expect([five.length, ...others.slice(0, 3).map((found: any[]) => found.length)]).toEqual([5, 1, 1, 1])
  const way = heard[4]
  // home again after the four, each later than the one before, with 45 minutes at each
  expect(way.legs).toHaveLength(5)
  expect(way.legs.map(({ to }: any) => to).at(-1)).toBe(OFFICE)
  for (let at = 1; at < way.legs.length; at++) expect(Date.parse(way.legs[at].leavesAt) - Date.parse(way.legs[at - 1].arrivesAt)).toBe(45 * 60_000)
  const { events } = trip
  const before = await eventsOf(trip.id)
  const [did] = before.filter(({ event }) => event.type === 'run.finished').map(({ event }) => event.output.did.split('\n'))
  expect(did).toHaveLength(4)
  for (const line of did) {
    expect(line).toMatch(/^\d\. \[.+\]\(https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=[^)]+\), there at /)
    expect(line).toContain(`, there at ${THURSDAY.slice(0, 11)}`)
  }
  // no other order of the four is shorter: the way in the order in which they were given takes longer
  script = ({ answers }): ReturnType<Script> => (answers.length === 0 ? { tool: 'way', input: { from: OFFICE, to: OFFICE, over: ['Hauptstraße 5, Bonn', ...CUSTOMERS.slice(1)], stay: 45, leaveAt: THURSDAY } } : (heard.push(answerOf(answers[0]!)), { says: { did: 'Compared' } }))
  await run({ case: 'as-given', customers: [] })
  expect(heard.at(-1).minutes).toBeGreaterThan(way.minutes)

  // the program does it by itself, within a minute after the end
  let gone: any[] = []
  await until('what may not be kept is gone', async () => (gone = await eventsOf(trip.id)).length > events, 75_000)
  const told = gone.at(-1).event
  expect(told).toMatchObject({ type: 'results.left', answers: 7, systems: [{ name: 'Google Maps', docs: 'https://cloud.google.com/maps-platform/terms/maps-service-terms' }] })
  expect(told.stays.flatMap(({ values }: any) => values)).toContain(idOfPlace('northwind'))
  const reads = gone.filter(({ event }) => event.type === 'action.done')
  expect(reads.map(({ values, event }) => [values, event.output])).toEqual(reads.map(() => ['left', null]))
  // the way and the map were asked for with addresses that Google had given
  expect(gone.filter(({ event }) => event.type === 'action.asked').map(({ values }) => values)).toEqual(['shown', 'shown', 'shown', 'shown', 'shown', 'left', 'left'])
  expect(gone[0]).toMatchObject({ values: 'shown', event: { type: 'run.started', input: { customers: CUSTOMERS } } })
  // whoever asked for the trip has it
  expect(gone.find(({ event }) => event.type === 'run.finished')).toMatchObject({ values: 'shown', event: { output: { did: did.join('\n') } } })
  // the picture went with the answer that brought it
  expect(told.files).toHaveLength(1)
  expect([...(await world.t.owner`select state from files where run_id = ${trip.id}`)]).toEqual([{ state: 'gone' }])

  // nowhere in the database, and nowhere in the folder of the objects
  for (const { table } of (await world.t.owner`select distinct table_name as table from information_schema.columns where table_schema = 'public' and column_name = 'run_id'`) as Array<{ table: string }>)
    expect([table, (await world.t.owner.unsafe(`select 1 from "${table}" x where run_id = $1 and to_jsonb(x)::text like $2`, [trip.id, '%50.80214%'])).length]).toEqual([table, 0])

  // a repeat cannot take over what is gone, and says why; from the first step on it asks Google anew
  const look = (step: string) => world.ask(otto, 'GET', `${AREA}/runs/${trip.id}/repeat?step=${step}`)
  const again = (step: string) => world.ask(otto, 'POST', `${AREA}/runs/${trip.id}/repeat`, { step, reason: 'Another day' })
  const why = { reason: 'results_left', message: expect.stringContaining('"Where we start"') }
  expect([await look('work'), await again('work')]).toMatchObject([{ status: 200, body: { whyNot: why } }, { status: 409, body: { error: why } }])
  expect(await look('office')).toMatchObject({ status: 200, body: { whyNot: null } })
  expect((await again('office')).status).toBe(200)
}, 120_000)
