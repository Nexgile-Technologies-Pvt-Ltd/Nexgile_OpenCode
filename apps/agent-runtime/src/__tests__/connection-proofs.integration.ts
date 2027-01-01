/** "Check everything" of a database, an index, a model and a service that looks at texts (RDY-4), over its routes, with the real program against a real PostgreSQL and the made-up others. */
import { MANY_PARTS } from '@nexgile/agent-runtime/proof'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { ALL_ON } from './all-parts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { openOnes, ProofsWorld } from './proofs-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

let world: ProofsWorld
let otto: TestCaller
let gina: TestCaller
beforeAll(async () => {
  world = await ProofsWorld.open()
  otto = await addPerson(world.program, 'Otto', { finance: ['operator', 'builder', 'auditor', 'approver'] })
  gina = await addPerson(world.program, 'Gina', { sales: ['administrator'] })
}, 120_000)
afterAll(() => world?.drop())

const refusal = ({ status, body }: { status: number; body: any }) => [status, body.error?.reason]
const factsOf = (last: any, step: string) => last.now.results.find((one: any) => one.step === step)?.facts
const all = async (area = 'finance') => (await call(world.program, world.ada, 'GET', `/api/v1/areas/${area}/checks-of-everything`)).body

test('the page lists what this area has, and how each kind was tried, when and with which version', async () => {
  const { here, tried, timeZone } = await all()
  expect(here).toEqual([
    { kind: 'index', name: 'handbooks', system: 'qdrant', title: 'Qdrant', checkedAt: null }, { kind: 'index', name: 'library', system: 'qdrant', title: 'Qdrant', checkedAt: null },
    { kind: 'index', name: 'notes', system: 'qdrant', title: 'Qdrant', checkedAt: null }, { kind: 'database', name: 'shop', system: 'postgresql', title: 'PostgreSQL', checkedAt: null },
    // a model that makes vectors answers no question, so it is not here
    { kind: 'model', name: 'main', system: 'anthropic', title: 'good-model', checkedAt: null }, { kind: 'cloud-check', name: 'safety', system: 'azure-content-safety', title: 'Azure AI Content Safety', checkedAt: null },
  ])
  // the business systems that are asked like a database have a part of their own, and an area without it hears nothing of them
  const apps = tried.filter((one: any) => ['salesforce', 'sap', 'servicenow', 'dynamics'].includes(one.system)).map((one: any) => one.system)
  expect(apps.toSorted()).toEqual(ALL_ON ? ['dynamics', 'salesforce', 'sap', 'servicenow'] : [])
  expect(tried).toHaveLength(38 + apps.length)
  expect(tried.find((one: any) => one.system === 'postgresql')).toMatchObject({ kind: 'database', title: 'PostgreSQL', with: 'program', version: expect.stringMatching(/^1[6-9]/), on: expect.stringMatching(/^20\d\d-/) })
  expect(timeZone).toBe('Europe/Berlin')
})

test('a database is only read, and nothing of the tables needs a schema that somebody has made', async () => {
  const { can, last, triedAt } = await world.look('database', 'shop')
  expect(can).toMatchObject({ system: 'postgresql', title: 'PostgreSQL', whyOnlyReads: 'only_reads', hasDear: false, connection: 'shop', script: { schema: expect.stringMatching(/^nexgile_check_\d{6}$/), isReaderKnown: true } })
  expect([last, triedAt]).toEqual([null, null])
  const over = await world.whole('database', 'shop')
  expect(over).toMatchObject({ state: 'done', why: null, by: { id: world.ada.id, name: 'Ada' }, left: [], isOld: false, given: { makes: false, costs: false, schema: null }, now: { made: 0, takenAway: 0, isWhole: false, doing: null, waits: null, version: expect.stringMatching(/^\d+/) } })
  expect(Object.values(openOnes(over)).filter((why) => why !== 'no_place')).toEqual([])
  expect(openOnes(over)).toMatchObject({ schema: 'no_place' })
  expect(refusal(await world.begin('database', 'shop', { makes: true }))).toEqual([409, 'only_reads'])
})

test('with the script of the page run, a database is checked with its tables, and they stay for the next time', async () => {
  const { script } = (await world.look('database', 'shop')).can
  expect(script.make.join('\n')).toContain(script.schema)
  await world.tables()
  const last = await world.whole('database', 'shop', { schema: script.schema })
  expect([last.state, openOnes(last)]).toEqual(['done', {}])
  expect(last.now.results.length).toBeGreaterThan(25)
  expect(factsOf(last, 'rows')).toMatchObject({ rows: 100_000 })
  await world.tables(false)
  // the name is the same one each time, so that nobody is left with a schema of yesterday
  expect((await world.look('database', 'shop')).can.script.schema).toBe(script.schema)
  for (const schema of ['Nexgile', 'a b', 'x"; drop schema public', '']) expect([schema, refusal(await world.begin('database', 'shop', { schema }))]).toEqual([schema, [400, 'bad_schema']])
})

test('an index is made, filled with many parts and taken away where the area and the connection are there for tests', async () => {
  const before = await world.there()
  const { can } = await world.look('index', 'handbooks')
  expect(can).toMatchObject({ system: 'qdrant', whyOnlyReads: null, script: null, place: new URL(world.store.url).host })
  expect(refusal(await world.begin('index', 'handbooks', { makes: true, place: 'another-place' }))).toEqual([400, 'not_its_place'])
  expect(refusal(await world.begin('index', 'handbooks', { makes: true, place: null }))).toEqual([400, 'not_its_place'])
  const last = await world.whole('index', 'handbooks', { makes: true })
  expect(last).toMatchObject({ state: 'done', why: null, left: [], now: { isWhole: true } })
  expect(Object.values(openOnes(last)).filter((why) => !['own_index', 'not_said'].includes(why))).toEqual([])
  expect(factsOf(last, 'many')).toMatchObject({ parts: MANY_PARTS })
  expect([last.now.made > 0, last.now.takenAway === last.now.made, await world.there()]).toEqual([true, true, before])
})

test('without a word, or for real work, an index is only looked at', async () => {
  const before = await world.there()
  const last = await world.whole('index', 'handbooks')
  expect(openOnes(last)).toMatchObject({ make: 'only_reads', many: 'only_reads', drop: 'only_reads' })
  expect([last.state, last.now.made, await world.there()]).toEqual(['done', 0, before])
  expect((await world.look('index', 'handbooks', { area: 'sales' })).can.whyOnlyReads).toBe('area_not_for_tests')
  expect(refusal(await world.begin('index', 'handbooks', { makes: true }, { area: 'sales' }))).toEqual([409, 'area_not_for_tests'])
  // one for real work stays so in an area for tests, and that of the company is never made
  for (const [name, why] of [['notes', 'connection_not_for_tests'], ['library', 'only_reads']] as const) {
    expect((await world.look('index', name)).can.whyOnlyReads).toBe(why)
    expect(refusal(await world.begin('index', name, { makes: true }))).toEqual([409, why])
  }
  // and it is not there, which the check says
  const other = await world.whole('index', 'library')
  expect(other.now.results[0]).toMatchObject({ step: 'sign_in', state: 'refused', because: 'no_index' })
})

test('a model answers short questions, and what costs more is asked only when somebody allows it', async () => {
  const before = world.vendors.seen.length
  expect((await world.look('model', 'main')).can).toMatchObject({ system: 'anthropic', title: 'good-model', hasDear: true, connection: 'cloud', whyOnlyReads: 'only_reads', script: null })
  const few = await world.whole('model', 'main')
  expect(openOnes(few)).toMatchObject({ longest: 'costs', too_long: 'costs', busy: 'costs' })
  expect(factsOf(few, 'tokens')).toMatchObject({ ours: expect.any(Number), theirs: expect.any(Number) })
  const short = world.vendors.seen.length - before
  const more = await world.whole('model', 'main', { costs: true })
  expect(Object.values(openOnes(more)).filter((why) => ['costs', 'stopped'].includes(why))).toEqual([])
  expect(world.vendors.seen.length - before - short).toBeGreaterThan(short)
  expect((await world.ask('GET', 'model', 'embedding')).status).toBe(404)
})

test('a service that looks at texts has to find each rule, in English and in German, and lets through what is harmless', async () => {
  const last = await world.whole('cloud-check', 'safety')
  expect([last.state, last.now.results.filter(({ state }: any) => state === 'differs' || state === 'refused')]).toEqual(['done', []])
  expect(last.now.results.filter(({ step, state }: any) => step === 'finds' && state === 'works').length).toBeGreaterThan(3)
  expect((await world.look('cloud-check', 'safety')).can).toMatchObject({ connection: null, whyOnlyReads: 'only_reads' })
})

test('when it came to its end, its day stands on the page and in the list, until the settings are others', async () => {
  const { triedAt } = await world.look('database', 'shop')
  expect(Date.parse(triedAt)).toBeGreaterThan(Date.now() - 600_000)
  expect((await all()).here.find((one: any) => one.name === 'shop').checkedAt).toBe(triedAt)
  const { connections } = (await call(world.program, world.ada, 'GET', '/api/v1/areas/finance/connections')).body
  expect(['shop', 'handbooks', 'notes'].map((name) => connections.find((one: any) => one.name === name).checkedAt)).toEqual([triedAt, expect.any(String), null])
  await world.t.owner`update connection_proofs set tried_what = 'of other settings', checked_what = 'of other settings' where name = 'shop' and area_id = 'finance'`
  expect((await all()).here.find((one: any) => one.name === 'shop').checkedAt).toBeNull()
  expect(await world.look('database', 'shop')).toMatchObject({ triedAt: null, last: { isOld: true } })
})

test('the report for an issue holds no value, no text, no address and no secret of the company, and neither does what the program keeps', async () => {
  for (const [kind, name] of [['database', 'shop'], ['index', 'handbooks'], ['model', 'main'], ['cloud-check', 'safety']] as const) {
    const { last } = await world.look(kind, name)
    const { status, body } = await world.ask('GET', kind, name, `/${last.id}/file`)
    expect([status, body.name]).toEqual([200, expect.stringMatching(/^nexgile-check-[a-z-]+-\d{4}-\d\d-\d\d\.md$/)])
    for (const secret of [world.database.password, new URL(world.store.url).host, new URL(world.vendors.address).host, 'handbooks']) expect([name, body.text.includes(secret)]).toEqual([name, false])
    expect((await world.ask('GET', kind, name, `/${crypto.randomUUID()}/file`)).status).toBe(404)
  }
  const kept = await world.kept()
  for (const secret of [world.database.password, 'Key-MARKER-of-the-store', 'made-up-key-of-a-model']) expect([secret, kept.includes(secret)]).toEqual([secret, false])
})

test('only an administrator of the area sees one or begins one, and an area does not reach the check of another', async () => {
  const id = crypto.randomUUID()
  for (const by of [otto, gina]) {
    for (const [method, more, body] of [['GET', '', undefined], ['POST', '', { id }], ['POST', '/stop', { id }], ['POST', '/clean-up', { id }], ['GET', `/${id}/file`, undefined]] as const) {
      const { status } = await world.ask(method, 'database', 'shop', more, body, { by })
      expect([method, more, status]).toEqual([method, more, by === otto ? 403 : 404])
    }
  }
  expect((await world.look('database', 'shop', { by: gina, area: 'sales' })).last).toBeNull()
  // one kind is not another one, and a connection of a third kind is none
  for (const [kind, name] of [['index', 'shop'], ['database', 'handbooks'], ['model', 'none'], ['cloud-check', 'none']] as const) expect([name, (await world.ask('GET', kind, name)).status]).toEqual([name, 404])
})

test('twice the same is one check, a second one waits for its end, and a stop ends it', async () => {
  // the store takes no call for a while, so that the check is still at work when somebody stops it
  world.store.order({ fault: 'unavailable', times: 3, path: '/points' })
  const { id } = await world.begin('index', 'handbooks', { makes: true })
  expect((await world.begin('index', 'handbooks', { makes: true, id })).status).toBe(200)
  expect(refusal(await world.begin('index', 'handbooks', {}))).toEqual([409, 'at_work'])
  await until('it has made something', async () => (await world.look('index', 'handbooks')).last.now?.made > 0)
  expect(refusal(await world.ask('POST', 'index', 'handbooks', '/clean-up', { id }))).toEqual([409, 'not_over'])
  for (let twice = 0; twice < 2; twice++) expect((await world.ask('POST', 'index', 'handbooks', '/stop', { id })).status).toBe(204)
  const last = await world.over('index', 'handbooks')
  world.store.settle()
  expect(last).toMatchObject({ id, state: 'stopped', why: 'asked', isStopAsked: true, left: [], now: { isStopped: true } })
  expect(await world.there()).toEqual([])
  expect(refusal(await world.ask('POST', 'index', 'handbooks', '/stop', { id }))).toEqual([409, 'is_over'])
  expect(refusal(await world.ask('POST', 'index', 'handbooks', '/clean-up', { id }))).toEqual([409, 'nothing_left'])
  expect((await world.ask('POST', 'index', 'handbooks', '/stop', { id: crypto.randomUUID() })).status).toBe(404)
})

test('the record of the area says who began which one, who stopped it and how it ended', async () => {
  const events = (await world.t.owner`select type, details from area_events where area_id = 'finance' and type like 'connection.check%' order by number`) as Array<{ type: string; details: any }>
  const mine = events.filter(({ details }) => details.kind === 'index').slice(-3)
  expect(mine).toMatchObject([
    { type: 'connection.check_started', details: { connection: 'handbooks', system: 'qdrant', changes: true } }, { type: 'connection.check_stopped', details: { connection: 'handbooks' } },
    { type: 'connection.checked', details: { connection: 'handbooks', state: 'stopped', why: 'asked', left: 0 } },
  ])
  expect(new Set(events.map(({ details }) => details.kind))).toEqual(new Set(['database', 'index', 'model', 'cloud-check']))
})
