/**
 * The memory services of the clouds, through HTTP and with the parts of the program at work (REM-1, #2165): connecting each of them with a key and as what
 * the Runtime is there, moving from one to another and stopping that, and what whoever runs the Runtime can forbid in the settings file. What each of
 * them can do wrong: packages/agent-runtime/src/agent-memory/service/__tests__.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { fillMemory, type MemoryServiceName } from '@nexgile/agent-runtime/agent-memory'
import { MADE_UP_CLOUD_MEMORIES, type MadeUpCloudMemory, madeUpSupermemory, madeUpToolsMemory } from '@nexgile/agent-runtime/testing'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'

type Cloud = Exclude<MemoryServiceName, 'mem0' | 'own'>
type Body = Record<string, unknown>
const PATH = '/api/v1/areas/finance/memory-service'
const DAY = 86_400_000
const TITLES = { agentcore: 'Bedrock AgentCore', azurefoundry: 'Azure AI Foundry', vertex: 'Vertex AI Memory Bank', supermemory: 'Supermemory', mcp: '127.0.0.1' } as const
const FOUND_AFTER = { agentcore: 60, azurefoundry: null, vertex: null, supermemory: 60, mcp: null } as const
let t: TestInstallation
let program: Program
let clouds: { [Name in Cloud]: Name extends keyof typeof MADE_UP_CLOUD_MEMORIES ? ReturnType<(typeof MADE_UP_CLOUD_MEMORIES)[Name]> : MadeUpCloudMemory }
let env: Record<string, string>
let ann: TestCaller
let adam: TestCaller
let eve: TestCaller

const inFinance = (text: string): string => withFeatures('memory', 'settings')(text).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n')
const PARTS: NonNullable<Parameters<TestInstallation['start']>[0]>['parts'] = ({ memoryServices, areaSettingsPart }) => [areaSettingsPart, memoryServices]
const start = (more = '') => t.start({ parts: PARTS, fetch: undefined, env }, t.settings((text) => text.replace(/^( {2}finance:\n)/m, `$1${more}`)))
beforeAll(async () => {
  clouds = { agentcore: MADE_UP_CLOUD_MEMORIES.agentcore(), azurefoundry: MADE_UP_CLOUD_MEMORIES.azurefoundry(), vertex: MADE_UP_CLOUD_MEMORIES.vertex(), supermemory: madeUpSupermemory(), mcp: madeUpToolsMemory() }
  for (const one of Object.values(clouds)) await one.service.open()
  t = await createInstallation(inFinance)
  env = Object.assign({}, t.env, ...Object.values(clouds).map((one) => one.env)) as Record<string, string>
  program = await start()
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator', 'operator'] })
  eve = await addPerson(program, 'Eve', { sales: ['administrator', 'operator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  for (const one of Object.values(clouds ?? {})) await one.service.close()
})

const at = async (caller = ann, running = program) => (await call(running, caller, 'GET', PATH)).body
const keep = (texts: string[], value = 'C-1', running = program) => {
  const { store, clock, content, settings } = running.runtime
  return fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', texts.map((text) => ({ package: 'refund', agent: 'helper', about: { field: 'customer_id', value }, text, keepMs: 90 * DAY })))
}
const changeOf = async (kind: Cloud, running = program) => ((await at(ann, running)).offers as Array<{ id: string; change: number | null }>).find(({ id }) => id === kind)!.change
/** Google signs in at its own address with the key of a service account, so here it is the role of the machine. */
const body = (kind: Cloud, isMachine = kind === 'vertex', more: Body = {}): Body => ({ ...clouds[kind].setting({ isMachine, isDirect: true }), ...(!isMachine && { key: { value: clouds[kind].key } }), replaces: null, reason: 'The group keeps the memory of all its agents there.', ...more })
const connect = async (kind: Cloud, given = body(kind), caller = adam, running = program) => call(running, caller, 'PUT', `${PATH}/${kind}`, { ...given, replaces: given.replaces ?? (await changeOf(kind, running)) })
const back = async (kind: Cloud, running = program) => call(running, adam, 'POST', `/api/v1/areas/finance/settings/memoryServices.${kind}/back`, { to: 0, replaces: await changeOf(kind, running), reason: 'It stays here.', knows: ['has_moved'] })
async function until<T>(ask: () => Promise<T>, is: (value: T) => boolean, withinMs = 20_000): Promise<T> {
  for (const last = Date.now() + withinMs; ; await Bun.sleep(50)) {
    const value = await ask()
    if (is(value)) return value
    if (Date.now() > last) throw new Error(`It did not become so: ${JSON.stringify(value)}`)
  }
}
type Stands = { service: { id: string; state: string } | null; others: Array<{ id: string; state: string }> }
const states = ({ service, others }: Stands): string => [...(service ? [service] : []), ...others].map(({ id, state }) => `${id} ${state}`).join(', ')
const become = (wanted: string, running = program) => until(() => at(ann, running), (now) => states(now) === wanted)
const shown = (kind: Cloud) => clouds[kind].shown().map(({ text }) => text).toSorted()

async function clean(running = program): Promise<void> {
  for (const { does } of Object.values(clouds)) {
    does.next.length = 0
    Object.assign(does, { showsLateMs: 0, listsLateMs: 0, isFull: false })
  }
  const now: Stands = await at(ann, running)
  for (const { id, state } of [...(now.service ? [now.service] : []), ...now.others]) if (state !== 'leaving') expect((await back(id as Cloud, running)).status).toBe(200)
  // what one of them was given and has not shown yet can still appear there, so the Runtime asks again some minutes later. No test waits for that
  for (const last = Date.now() + 1_500; states(await at(ann, running)) !== '' && Date.now() < last; await Bun.sleep(50));
  const left: Stands = await at(ann, running)
  for (const { id } of [...(left.service ? [left.service] : []), ...left.others]) {
    await call(running, adam, 'POST', `${PATH}-give-up`, { service: id, reason: 'The next test begins.' })
    clouds[id as Cloud].kept.clear()
  }
  await become('', running)
  await t.owner`delete from agent_memories where area_id = 'finance'`
}

describe.each(['agentcore', 'azurefoundry', 'vertex', 'supermemory'] as const)('%s', (kind) => {
  beforeEach(() => clean(), 60_000)

  test('is offered with what it asks for and what it promises, connected, used and brought back', async () => {
    await keep(['Has a dog.', 'Pays with an invoice.'])
    const offer = (await at()).offers.find(({ id }: { id: string }) => id === kind)
    expect(offer).toMatchObject({ title: TITLES[kind], whyNot: null, promises: { foundAfter: FOUND_AFTER[kind] } })
    expect(offer.fields.length > 0).toBe(kind !== 'supermemory')
    const answer = await connect(kind)
    expect([answer.status, answer.body]).toEqual([200, { state: 'connected', foundAfterMs: expect.any(Number) }])
    const now = await become(`${kind} used`)
    expect(now.service).toMatchObject({
      title: TITLES[kind], key: kind === 'vertex' ? 'none' : 'kept', signIn: kind === 'vertex' ? 'machine' : 'key', isBroken: false, away: null, counts: { there: 2, waiting: 0 },
      place: (clouds[kind].setting() as { place?: Body }).place ?? {}, change: { by: { id: adam.id, name: 'Adam' }, reason: 'The group keeps the memory of all its agents there.' },
    })
    expect(shown(kind)).toEqual(['Has a dog.', 'Pays with an invoice.'])
    const found = (await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=invoice')).body
    expect(found.entries.map(({ text }: { text: string }) => text)).toEqual(['Pays with an invoice.'])
    // the key is in no answer, no event, no setting and no line of the log
    expect(JSON.stringify([now, await t.owner`select details from area_events`, await t.owner`select value from area_settings`, await t.owner`select * from secrets`, t.lines])).not.toContain(clouds[kind].key)
    expect((await back(kind)).status).toBe(200)
    expect((await become('')).last).toMatchObject({ title: TITLES[kind], deleted: 2, left: null })
    expect([shown(kind), (await at()).entries]).toEqual([[], 2])
  }, 60_000)

  test('is refused with the field that is wrong, and nothing leaves', async () => {
    await keep(['Has a dog.'])
    const given = body(kind) as { place?: Record<string, string> } & Body
    const [name] = Object.keys(given.place ?? {})
    for (const [more, field] of [
      ...(name === undefined ? [] : ([[{ place: {} }, `value.place.${name}`], [{ place: { ...given.place, [name]: 'not a place!' } }, `value.place.${name}`]] as const)),
      [{ place: { ...given.place, other: 'x' } }, name === undefined ? 'value.place' : 'value.place.other'],
      [{ address: 'https://10.0.0.7' }, 'value.address'],
      [{ textsLeaveTheNetwork: false }, 'textsLeaveTheNetwork'],
      [{ reason: ' ' }, 'reason'],
      ...(kind === 'vertex' ? ([[{ signIn: 'key' }, 'key'], [{ signIn: 'key', key: { value: '{"type":"service_account"}' } }, 'key'], [{ signIn: 'workload' }, 'value.signIn']] as const) : ([[{ key: undefined }, 'key'], [{ key: { value: 'wrong' } }, 'key'], [{ key: { value: ' ' } }, 'key']] as const)),
    ] as ReadonlyArray<readonly [Body, string]>) {
      const answer = await connect(kind, { ...given, ...more })
      expect([more, answer.status, answer.body.error.fields?.[0]?.field]).toEqual([more, 400, field])
    }
    expect([(await at()).service, shown(kind)]).toEqual([null, []])
    expect((await connect(kind, given, ann)).status).toBe(403)
    expect((await connect(kind, given, eve)).status).toBe(404)
  }, 60_000)
})

describe('from one to another', () => {
  beforeEach(async () => {
    await clean()
    await keep(['Has a dog.', 'Pays with an invoice.', 'Wants letters in German.'])
    expect((await connect('azurefoundry')).status).toBe(200)
    await become('azurefoundry used')
  }, 60_000)

  test('agents read from the first until everything is in the second, and then the first is empty and its setting is gone', async () => {
    clouds.vertex.does.showsLateMs = 5_000
    clouds.vertex.does.listsLateMs = 5_000
    // the trial looks for its own entry as long as a service may take
    expect((await connect('vertex')).status).toBe(200)
    const meanwhile = await become('azurefoundry used, vertex moving')
    expect(meanwhile.others[0]).toMatchObject({ title: TITLES.vertex, change: { by: { name: 'Adam' } }, isBroken: false })
    // a third one waits
    const third = await connect('agentcore')
    expect([third.status, third.body.error.reason, third.body.error.message]).toEqual([409, 'in_use', expect.stringContaining('is moving to another service')])
    await become('vertex used')
    expect([shown('azurefoundry'), shown('vertex')]).toEqual([[], ['Has a dog.', 'Pays with an invoice.', 'Wants letters in German.']])
    const changes = (await t.owner`select value, by_id as by, reason from area_settings where area_id = 'finance' and name = 'memoryServices.azurefoundry' order by number desc limit 1`) as Array<{ value: unknown; by: string; reason: string }>
    expect(changes[0]).toEqual({ value: null, by: adam.id, reason: `Everything has moved to ${TITLES.vertex}.` })
    expect((await t.owner`select name from secrets where area_id = 'finance' and name like 'memory:%'`).length).toBe(0)
    // and it can come back to the first one
    expect((await connect('azurefoundry')).status).toBe(200)
    await become('azurefoundry used')
  }, 90_000)

  test('the area is stopped: nothing goes there and the answer says so, and it goes on by itself when the stop is lifted', async () => {
    const stops = '/api/v1/areas/finance/stops'
    expect((await at()).isStopped).toBe(false)
    const { body: { stop } } = await call(program, ann, 'POST', stops, { covers: 'area', form: 'pause', reason: 'Somebody has asked for it.' })
    expect((await connect('vertex')).status).toBe(200)
    // longer than the carrier waits between two looks
    await Bun.sleep(6_000)
    expect([states(await at()), (await at()).isStopped, shown('vertex')]).toEqual(['azurefoundry used, vertex moving', true, []])
    expect((await call(program, ann, 'DELETE', `${stops}/${stop.stopId}`, { reason: 'It goes on.' })).status).toBe(204)
    expect((await become('vertex used')).isStopped).toBe(false)
    expect(shown('vertex').length).toBeGreaterThan(0)
    expect((await connect('azurefoundry')).status).toBe(200)
    await become('azurefoundry used')
  }, 60_000)

  test('stopped in the middle: the second forgets, the first goes on', async () => {
    clouds.agentcore.does.showsLateMs = 3_000
    clouds.agentcore.does.listsLateMs = 3_000
    expect((await connect('agentcore')).status).toBe(200)
    await become('azurefoundry used, agentcore moving')
    expect((await back('agentcore')).status).toBe(200)
    expect(states(await at())).toBe('azurefoundry used, agentcore leaving')
    expect((await call(program, adam, 'POST', `${PATH}-give-up`, { service: 'azurefoundry', reason: 'The wrong one.' })).status).toBe(409)
    expect((await call(program, adam, 'POST', `${PATH}-give-up`, { service: 'agentcore', reason: 'Nobody waits for it.' })).status).toBe(200)
    expect([states(await at()), shown('azurefoundry').length]).toEqual(['azurefoundry used', 3])
    clouds.agentcore.kept.clear()
  }, 60_000)

  test('stopped a moment too late: nobody loses the services without knowing it', async () => {
    clouds.vertex.does.listsLateMs = 2_000
    expect((await connect('vertex')).status).toBe(200)
    await become('azurefoundry used, vertex moving')
    const replaces = await changeOf('vertex')
    await until(() => at(), (now) => states(now).startsWith('vertex used'))
    const stop = (knows?: string[]) => call(program, adam, 'POST', '/api/v1/areas/finance/settings/memoryServices.vertex/back', { to: 0, replaces, reason: 'It stays where it was.', ...(knows && { knows }) })
    const late = await stop()
    const message = `Everything has moved from Azure AI Foundry to ${TITLES.vertex}, and agents read there. Without ${TITLES.vertex} the memory comes back into the database of the Runtime, and not to Azure AI Foundry.`
    expect([late.status, late.body.error.reason, late.body.error.fields]).toEqual([409, 'to_confirm', [{ field: 'knows.has_moved', message }]])
    await become('vertex used')
    expect((await stop(['has_moved'])).status).toBe(200)
    await become('')
  }, 60_000)

  test('two people connect two services at the same moment: the one who did not know of the other is told, and nothing is replaced in silence', async () => {
    const secrets = async () => ((await t.owner`select name from secrets where area_id = 'finance' and name like 'memory:%' order by name`) as Array<{ name: string }>).map(({ name }) => name)
    const seen = (kind: Cloud, instead: string | null) => ({ ...body(kind), instead })
    const behind = [409, 'behind', expect.stringContaining('has connected another memory service in the meantime')]
    const refusal = ({ status, body: { error } }: Awaited<ReturnType<typeof connect>>) => [status, error?.reason, error?.message]
    // this person has seen that agents read from the database of the Runtime. The service is not even asked
    const [asked, before] = [clouds.supermemory.service.asked.length, await changeOf('supermemory')]
    expect([refusal(await connect('supermemory', seen('supermemory', null))), clouds.supermemory.service.asked.length - asked]).toEqual([behind, 0])
    // somebody brings the memory back while the other service is tried
    clouds.supermemory.does.showsLateMs = 3_000
    const trying = connect('supermemory', seen('supermemory', 'azurefoundry'))
    await until(async () => clouds.supermemory.service.asked.length - asked, (more) => more > 0)
    expect((await back('azurefoundry')).status).toBe(200)
    expect(refusal(await trying)).toEqual(behind)
    clouds.supermemory.does.showsLateMs = 0
    await become('')
    expect([await secrets(), await changeOf('supermemory'), shown('supermemory')]).toEqual([[], before, []])
    // whoever has seen it does it, and the same request once more, because its answer got lost, is the same change
    expect((await connect('azurefoundry', seen('azurefoundry', null))).status).toBe(200)
    await become('azurefoundry used')
    const given = seen('supermemory', 'azurefoundry')
    const once = () => call(program, adam, 'PUT', `${PATH}/supermemory`, given)
    expect((await once()).status).toBe(200)
    await become('supermemory used')
    const change = await changeOf('supermemory')
    expect([(await once()).status, await changeOf('supermemory'), states(await at())]).toEqual([200, change, 'supermemory used'])
    expect((await back('supermemory')).status).toBe(200)
    await become('')
  }, 60_000)

  test('a service that ends while somebody looks is never shown as one whose setting does not hold', async () => {
    const pages = program.runtime.memoryServicePages as unknown as { options: { desk: { state(area: string): Promise<unknown> } } }
    const { desk } = pages.options
    // so slow that somebody can look before it is over
    clouds.azurefoundry.service.answersAfterMs = 200
    expect((await back('azurefoundry')).status).toBe(200)
    let looks = 0
    pages.options.desk = Object.assign(Object.create(desk) as typeof desk, {
      async state(area: string) {
        const stands = await desk.state(area)
        // between the first look and the second one
        if (looks++ === 0) await until(async () => (await t.owner`select from memory_services where area_id = 'finance' and state <> 'over'`).length, (open) => open === 0)
        return stands
      },
    })
    try {
      const now = await at()
      expect([looks, now.service, now.last]).toEqual([2, null, expect.objectContaining({ title: 'Azure AI Foundry', deleted: 3 })])
    } finally {
      clouds.azurefoundry.service.answersAfterMs = 0
      pages.options.desk = desk
    }
  }, 60_000)

  test('another key is given to the one that is named, and the other keeps its own', async () => {
    clouds.agentcore.does.showsLateMs = 8_000
    clouds.agentcore.does.listsLateMs = 8_000
    await connect('agentcore')
    await become('azurefoundry used, agentcore moving')
    const give = (value: string, service?: string) => call(program, adam, 'PUT', `${PATH}-key`, { value, ...(service && { service }) })
    expect((await give('no key of aws', 'agentcore')).body.error.fields[0]).toEqual({ field: 'key', message: 'It is not the id of an access key, a colon and its secret access key.' })
    expect((await give(clouds.agentcore.key, 'vertex')).status).toBe(404)
    expect((await give(clouds.agentcore.key, 'agentcore')).body).toEqual({ state: 'given' })
    expect((await give(clouds.azurefoundry.key)).body).toEqual({ state: 'given' })
    expect((await t.owner`select name from secrets where area_id = 'finance' and name like 'memory:%' order by name`).map(({ name }: { name: string }) => name)).toEqual(['memory:agentcore', 'memory:azurefoundry'])
  }, 60_000)
})

describe('what the settings file says', () => {
  test('as the machine only at a host that it names, and not at all in an area that may use none', async () => {
    await clean()
    await program.stop()
    // the address of the made-up service is inside, so the first line is what lets it in at all
    program = await start('    memory: { services: [vertex, mem0], waitSeconds: 0.5 }\n')
    const { offers } = await at()
    expect(offers.filter(({ whyNot }: { whyNot: string | null }) => whyNot === null).map(({ id }: { id: string }) => id)).toEqual(['mem0', 'vertex'])
    const refused = await connect('agentcore')
    expect([refused.status, refused.body.error.fields[0].message]).toEqual([400, expect.stringContaining('Whoever runs the Runtime has said in the settings file which memory services')])
    const elsewhere = await connect('vertex', { ...body('vertex'), address: 'https://europe-west4-aiplatform.googleapis.com' })
    expect([elsewhere.status, elsewhere.body.error.fields[0]]).toEqual([400, { field: 'value.signIn', message: expect.stringContaining('can name the host "europe-west4-aiplatform.googleapis.com" there') }])
    expect((await connect('vertex')).status).toBe(200)
    await become('vertex used')
  }, 60_000)

  test('one that is forbidden afterwards gets nothing more, agents read here, and it still deletes when it is left', async () => {
    await keep(['Has a dog.'])
    // also written down here: a program that is stopped between the two leaves it to the next one after some minutes
    await until(at, ({ service }) => service.counts.there === 1)
    expect(shown('vertex')).toHaveLength(1)
    await program.stop()
    program = await start('    memory: { services: [] }\n')
    expect((await at()).service).toMatchObject({ id: 'vertex', state: 'used', isBroken: true })
    await keep(['Has a cat.'])
    const asked = clouds.vertex.service.asked.length
    program.runtime.memoryServices.ring('finance')
    await Bun.sleep(500)
    const found = (await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=cat')).body
    expect([found.entries.length, clouds.vertex.service.asked.length - asked, shown('vertex')]).toEqual([1, 0, ['Has a dog.']])
    expect((await back('vertex')).status).toBe(200)
    await become('')
    expect(shown('vertex')).toEqual([])
  }, 60_000)

  test('a step waits for a slow service as long as the area says, and goes on without it', async () => {
    await program.stop()
    program = await start('    memory: { waitSeconds: 0.5 }\n')
    await clean()
    await keep(['Has a dog.'])
    await connect('vertex')
    await become('vertex used')
    clouds.vertex.service.answersAfterMs = 5_000
    const began = performance.now()
    const found = (await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=dog')).body
    const took = performance.now() - began
    clouds.vertex.service.answersAfterMs = 0
    expect([found.without, found.entries.length]).toEqual(['service_away', 1])
    expect(took).toBeGreaterThan(400)
    expect(took).toBeLessThan(1_500)
  }, 60_000)
})

describe('what the rules of the organisation say', () => {
  let number = 0
  const version = async (memory: OrganizationRules['memory'], running = program) => {
    const file = await rulesFile(RELEASE_KEY.signer, ++number, { ...(memory && { memory }) })
    expect(await running.runtime.organizationRules.take(file, { kind: 'server', name: 'test' })).toMatchObject({ kind: 'taken' })
  }
  const offered = async () => ((await at()).offers as Array<{ id: string; forbiddenBy: string | null }>).filter(({ forbiddenBy }) => forbiddenBy === null).map(({ id }) => id)
  beforeAll(async () => {
    await program.stop()
    program = await start()
    await clean()
  }, 60_000)

  test('a service that they do not name cannot be connected: the page says it before, and the route refuses it', async () => {
    await version({ services: ['vertex'] })
    expect(await offered()).toEqual(['vertex'])
    expect((await at()).offers[0]).toMatchObject({ id: 'mem0', forbiddenBy: 'organization', whyNot: 'The rules of the organization name the memory services that may be used, and this one is not among them.' })
    const asked = clouds.agentcore.service.asked.length
    const refused = await connect('agentcore')
    expect([refused.status, refused.body.error.fields[0].message, clouds.agentcore.service.asked.length]).toEqual([400, expect.stringContaining('The rules of the organization name the memory services'), asked])
    expect((await connect('vertex')).status).toBe(200)
    await become('vertex used')
  }, 60_000)

  test('a new version stops at once what is connected: nothing goes there, no agent reads there, and with the next one it goes on', async () => {
    await keep(['Has a dog.'])
    await until(async () => shown('vertex'), (texts) => texts.length === 1)
    await version({ services: [] })
    expect(await offered()).toEqual([])
    expect((await at()).service).toMatchObject({ id: 'vertex', state: 'used', isBroken: true })
    const asked = clouds.vertex.service.asked.length
    await keep(['Has a cat.'])
    program.runtime.memoryServices.ring('finance')
    await Bun.sleep(500)
    expect((await call(program, ann, 'GET', '/api/v1/areas/finance/memory-found?search=cat')).body.entries).toHaveLength(1)
    expect([clouds.vertex.service.asked.length - asked, shown('vertex')]).toEqual([0, ['Has a dog.']])
    await version(undefined)
    expect((await at()).service).toMatchObject({ id: 'vertex', state: 'used', isBroken: false })
    expect(await until(async () => shown('vertex'), (texts) => texts.length === 2)).toEqual(['Has a cat.', 'Has a dog.'])
  }, 60_000)

  test('and what stands there is still deleted when somebody brings it back', async () => {
    await version({ services: [] })
    expect((await back('vertex')).status).toBe(200)
    await become('')
    expect(shown('vertex')).toEqual([])
    const refused = await connect('vertex')
    expect([refused.status, refused.body.error.fields[0].message]).toEqual([400, expect.stringContaining('The rules of the organization say that what agents remember stays in this network.')])
  }, 60_000)
})
