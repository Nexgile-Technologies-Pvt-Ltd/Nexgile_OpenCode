/**
 * The page of the models through HTTP (MDL-2): the models of each role in their order, for whom each one works, how its last test ended, and the
 * change of a list. With the real program, a real release and made-up vendors. `every-route` asks who may call each route.
 */
import { madeUpPart } from '@nexgile/agent-runtime/releases/testing'
import { addStop, answeredAgain, failedAgain, refusedNow } from '@nexgile/agent-runtime/store'
import { goodAtTheTest, type MadeUpVendors, startVendors, type VendorPlan } from '@nexgile/agent-runtime/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { bookingFiles } from './agent-things.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const KEY = 'MARKER-4d20'
const MODELS = '/api/v1/areas/finance/models'
const MAIN = '/api/v1/areas/finance/settings/models.main'
const PRICES = 'prices: { input: "3.00", output: "15.00" }'
const settings = (vendors: MadeUpVendors) => `models:
  connections:
    cloud: { kind: anthropic, address: '${vendors.address}', key: { env: CLOUD_KEY }, labels: [eu, no-training] }
    house: { kind: openai-compatible, address: '${vendors.address}/v1/secret-path', key: none, labels: [eu] }
    far: { kind: amazon-bedrock, region: us-east-1, access: machine }
    azure: { kind: azure-openai, address: 'https://made-up.example.test', key: { env: CLOUD_KEY } }
    here: { kind: on-this-machine, folder: /made-up }
  areas:
    finance:
      main:
        connection: house
        model: large
        ${PRICES}
        temperature: 0.2
        slowAfter: 5
        next:
          - { connection: cloud, model: medium, ${PRICES}, when: [away] }
          - { connection: far, model: us.small, ${PRICES} }
          - { connection: house, model: without-price }
      judge: { connection: house, model: large }
`
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let who: Record<'administrator' | 'operator' | 'auditor' | 'builder' | 'approver' | 'other', TestCaller>

beforeAll(async () => {
  vendors = await startVendors()
  const ledgerly = `    connections:\n      ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } }\n    roles:\n`
  t = await createInstallation((text) => withFeatures('models', 'settings')(text).replaceAll('    roles:\n', ledgerly) + settings(vendors))
  t.env.CLOUD_KEY = KEY
  // the program tests nothing by itself here: each test says when
  program = await t.start({ parts: () => [], env: { CLOUD_KEY: KEY } })
  const person = (name: string, area: string, role: string) => addPerson(program, name, { [area]: [role] })
  who = {
    administrator: await person('Ada', 'finance', 'administrator'), operator: await person('Otto', 'finance', 'operator'), auditor: await person('Aud', 'finance', 'auditor'),
    builder: await person('Bill', 'finance', 'builder'), approver: await person('App', 'finance', 'approver'), other: await person('Sue', 'sales', 'administrator'),
  }
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})
beforeEach(() => vendors.reset())

const list = async (by: TestCaller = who.auditor) => (await call(program, by, 'GET', MODELS)).body
const role = async (name = 'main') => (await list()).roles.find((one: { role: string }) => one.role === name)
const ask = (body: object, by: TestCaller = who.administrator) => call(program, by, 'POST', `${MODELS}/test`, body)
const TOOL: VendorPlan = { kind: 'tool', name: 'note', input: '{"word":"ready"}' }
const medium = { connection: 'cloud', model: 'medium', thinking: 'off', temperature: 0.2 }

describe('what the page shows', () => {
  test('nothing is active and nothing tested yet: the models in their order, and why none steps in', async () => {
    const found = await list()
    expect(found).toMatchObject({ timeZone: 'Europe/Berlin', labels: [] })
    // no key, no path and nothing of a model that makes vectors
    const ofFile = { from: 'file', signIn: 'key', signsInAs: null, key: 'elsewhere', secrets: [], tested: [], good: 0, change: null, waits: null }
    expect(found.connections).toEqual([
      { ...ofFile, name: 'cloud', kind: 'anthropic', labels: ['eu', 'no-training'], at: new URL(vendors.address).host, mostTemperature: 1 },
      { ...ofFile, name: 'house', kind: 'openai-compatible', labels: ['eu'], at: new URL(vendors.address).host, mostTemperature: 2, signIn: 'none', key: 'none' },
      { ...ofFile, name: 'far', kind: 'amazon-bedrock', labels: [], at: 'us-east-1', mostTemperature: 1, signIn: 'machine', key: 'none' },
      { ...ofFile, name: 'azure', kind: 'azure-openai', labels: [], at: 'made-up.example.test', mostTemperature: 2 },
    ])
    expect(JSON.stringify(found)).not.toMatch(/secret-path|MARKER|CLOUD_KEY/)
    expect(found.roles.map((one: { role: string }) => one.role)).toEqual(['main', 'judge'])
    const [main, judge] = found.roles
    expect(main).toMatchObject({ writes: true, agents: 0, packages: [], labels: [], thinking: 'off', temperature: 0.2, topP: null, mostTemperature: 1, slowAfter: 5, setting: { may: 'free', change: null, waits: null, value: { connection: 'house', model: 'large', next: [{ model: 'medium', when: ['away'] }, {}, {}] } } })
    expect(main.models.map(({ connection, model, when, staysOut, test: last }: any) => [connection, model, when, staysOut, last])).toEqual([
      ['house', 'large', null, null, null], ['cloud', 'medium', ['away'], 'not_tested', null], ['far', 'us.small', ['away', 'slow', 'limit'], 'not_tested', null], ['house', 'without-price', ['away', 'slow', 'limit'], 'not_tested', null],
    ])
    expect(main.models[0]).toMatchObject({ price: { input: '3.00', output: '15.00', from: 'settings' }, isTesting: false, away: null, stopped: null, notFor: [], moreNotFor: false })
    expect(main.models[3].price).toBeNull()
    // each agent has a limit for its money, so without a price of the first model none can work
    expect(judge).toMatchObject({ slowAfter: 30, temperature: null, models: [{ model: 'large', knownAs: null, when: null, price: null, staysOut: 'no_price' }] })
  })

  test('an active release: how many agents have the role, and which models it has not passed its tests with', async () => {
    const files = bookingFiles({ readers: 2 })
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package is broken')
    const values = { values: { thinking: 'off' as const, temperature: 0.2 } }
    const part = (name: string, more = {}) => madeUpPart(read.package.model, { main: name }, new Date(), { models: { main: { name, version: null, ...values } }, ...more })
    const releaseId = await installedRelease(program, { files, tested: { parts: [part('large'), part('medium', { reserveFor: 'main' })] } })
    expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
    const main = await role()
    expect(main).toMatchObject({ agents: 4, packages: ['bookings'] })
    expect(main.models.map(({ notFor }: any) => notFor)).toEqual([[], [], [{ package: 'bookings', agent: null, why: 'tests', labels: [] }], [{ package: 'bookings', agent: null, why: 'tests', labels: [] }]])
  })

  test('an agent that asks for a label: each model that lacks it is named with the label, and a role without a model is there too', async () => {
    const files = bookingFiles({ name: 'private' })
    const text = new TextDecoder().decode(files.get('agents/refund-booker.yaml'))
    files.set('agents/refund-booker.yaml', new TextEncoder().encode(`${text.trimEnd()}\nmodel_labels: [eu, no-training]\n`))
    const releaseId = await installedRelease(program, { files })
    // the first model lacks one of them, so nobody can make it active here. One that was active before a change of the settings stays so
    expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'refused' })
    await t.owner`insert into active_releases (area_id, package, release_id, activated_by, activated_at, reason) select area_id, package, id, 'test', now(), 'New' from releases where id = ${releaseId}`
    const main = await role()
    expect(main).toMatchObject({ packages: ['bookings', 'private'], labels: ['eu', 'no-training'] })
    const lacks = main.models.map(({ notFor }: any) => notFor.filter(({ why }: any) => why === 'labels'))
    expect(lacks).toEqual([
      [{ package: 'private', agent: 'refund-booker', why: 'labels', labels: ['no-training'] }], [],
      [{ package: 'private', agent: 'refund-booker', why: 'labels', labels: ['eu', 'no-training'] }], [{ package: 'private', agent: 'refund-booker', why: 'labels', labels: ['no-training'] }],
    ])
    await t.owner`delete from active_releases where release_id = ${releaseId}`
  })

  test('a model that is away, and one that a person has stopped', async () => {
    const { runtime } = program
    vendors.plan({ kind: 'error', status: 503 }, { kind: 'error', status: 503 })
    await runtime.models.call({ areaId: 'finance', releaseDigest: '', role: 'main', instructions: 'x', messages: [{ role: 'user', text: 'Hello' }], tools: [], maxOutputTokens: 100 })
    await runtime.store.inArea('finance', (tx) => addStop(tx, { id: 's-1', covers: 'model', target: 'medium', form: 'pause', reason: 'It invents invoices.', by: who.operator.id, at: runtime.clock.now() }))
    const { models } = await role()
    expect(models[0]).toMatchObject({ away: { reason: 'away', since: expect.any(String), nextTryAt: expect.any(String) }, stopped: null })
    expect(models[1]).toMatchObject({ away: null, stopped: { reason: 'It invents invoices.', by: 'Otto' } })
    await t.owner`delete from stops where id = 's-1'`
  })

  test('a key that is refused stands there too, and of a role without a list only what somebody has found out within two hours', async () => {
    const LARGE = { connection: 'house', model: 'large' }
    const { store } = program.runtime
    const known = async (minutes: number, reason: 'refused' | 'away') => {
      const at = new Date(Date.now() - minutes * 60_000)
      const row = { ...LARGE, reason: 'away' as const, since: at, failures: 1, triedAt: at, nextTryAt: at, message: '503' }
      await store.inArea('finance', async (tx) => {
        await answeredAgain(tx, LARGE)
        await (reason === 'away' ? failedAgain(tx, LARGE, () => row) : refusedNow(tx, LARGE, { reason, message: '401', begun: at, at }, 0))
      })
      const { roles } = await list()
      return ['main', 'judge'].map((name) => roles.find((one: { role: string }) => one.role === name).models[0].away).map((away) => away && [away.reason, away.nextTryAt === null])
    }
    expect(await known(119, 'refused')).toEqual([['refused', true], ['refused', true]])
    expect(await known(121, 'refused')).toEqual([null, null])
    // the list of the role goes by it, however old it is
    expect(await known(119, 'away')).toEqual([['away', false], ['away', true]])
    expect(await known(121, 'away')).toEqual([['away', false], null])
    await store.inArea('finance', (tx) => answeredAgain(tx, LARGE))
  })

  test('without the part "settings", the page only shows', async () => {
    const readsOnly = await t.start({ parts: () => [], env: { CLOUD_KEY: KEY } }, t.settings((text) => text.replaceAll('features: [models, settings]', 'features: [models]'), ['settings']))
    const { body } = await call(readsOnly, who.administrator, 'GET', MODELS)
    expect(body.roles.map((one: { setting: unknown }) => one.setting)).toEqual([null, null])
    await readsOnly.stop()
  })
})

describe('the test of a model', () => {
  test('a good one is in the list, with who asked, what it needed and what each question brought', async () => {
    vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
    const { status, body } = await ask(medium, who.operator)
    expect({ status, body }).toMatchObject({ status: 200, body: { state: 'over', test: { problem: null, ms: expect.any(Number), version: expect.any(String), by: { id: who.operator.id, name: 'Otto' } } } })
    expect((await role()).models[1]).toMatchObject({ staysOut: null, test: body.test, isTesting: false })
    expect(body.test.lines.map(({ question, state }: { question: string; state: string }) => [question, state])).toEqual([['answers', 'yes'], ['tool', 'yes'], ['shape', 'yes'], ['stream', 'yes'], ['picture', 'yes']])
    expect(vendors.seen).toHaveLength(3)
  })

  test('one that calls no tool does not step in, and the page has the reason', async () => {
    vendors.plan({ kind: 'text', text: ['ready'] })
    expect((await ask({ connection: 'house', model: 'without-price', temperature: 0.2 })).body).toMatchObject({ state: 'over', test: { problem: { code: 'no_tool_call', message: expect.any(String) } } })
    expect((await role()).models[3]).toMatchObject({ staysOut: 'test_failed' })
    vendors.plan(TOOL)
    await ask({ connection: 'house', model: 'without-price', temperature: 0.2 })
    // the first one has a price, and an agent with a limit of money counts on it
    expect((await role()).models[3]).toMatchObject({ staysOut: 'no_price', test: { problem: null, costUsd: null } })
  })

  test('two at the same time: one asks the vendor, and both hear how it ended', async () => {
    vendors.plan({ kind: 'text', text: ['One ', 'after ', 'the ', 'other.'], pauseMs: 200 })
    const first = ask({ ...medium, model: 'twice' })
    while (vendors.seen.length === 0) await Bun.sleep(10)
    const second = await ask({ ...medium, model: 'twice' })
    expect(second.body).toMatchObject({ state: 'over', test: { problem: { code: 'no_tool_call' } } })
    expect(second.body).toEqual((await first).body)
    expect(vendors.seen).toHaveLength(3)
  })

  test('an operator tests what is in the settings, and nothing else', async () => {
    const refused = await ask({ ...medium, model: 'something-dear' }, who.operator)
    expect(refused).toMatchObject({ status: 403, body: { error: { code: 'forbidden', reason: 'not_in_settings' } } })
    expect((await ask({ ...medium, temperature: 0.9 }, who.operator)).status).toBe(403)
    expect(vendors.seen).toHaveLength(0)
  })

  test.each([
    ['a connection that is not there', { ...medium, connection: 'nobody' }, 'connection'],
    ['the model that makes vectors', { ...medium, connection: 'here' }, 'connection'],
    ['a temperature that this kind does not take', { ...medium, temperature: 1.5 }, 'temperature'],
    ['a temperature that nobody takes', { ...medium, temperature: 3 }, 'temperature'],
    ['a field too many', { ...medium, question: 'Say my name' }, 'body'],
  ])('%s is refused before anything is sent', async (_name, body, field) => {
    const answer = await ask(body)
    expect(answer.status).toBe(400)
    expect(answer.body.error.fields[0].field).toContain(field)
    expect(vendors.seen).toHaveLength(0)
  })
})

describe('the change of a list', () => {
  const change = async (value: object, replaces: number | null, by = who.administrator) => call(program, by, 'PUT', MAIN, { value, replaces, reason: 'Another order' })

  test('another order holds at once, keeps the tests, and a second person who saw the old one is told', async () => {
    const before = await role()
    const { next, ...first } = before.setting.value
    const [second, ...rest] = next
    const { when: _when, ...promoted } = second
    const value = { ...promoted, thinking: first.thinking, temperature: first.temperature, slowAfter: 5, next: [{ connection: first.connection, model: first.model, prices: first.prices }, ...rest] }
    const [ada, max] = await Promise.all([change(value, null), change({ ...value, slowAfter: 9 }, null)])
    expect([ada!.status, max!.status].toSorted()).toEqual([200, 409])
    const after = await role()
    expect(after.models.slice(0, 2).map(({ model, when }: any) => [model, when])).toEqual([['medium', null], ['large', ['away', 'slow', 'limit']]])
    expect(after.models[0].test).toEqual(before.models[1].test)
    expect(after.setting.change).toMatchObject({ number: 1, by: { id: who.administrator.id, name: 'Ada' }, reason: 'Another order' })
  })

  test('a value that is not usable names its field', async () => {
    const { setting } = await role()
    const answer = await change({ ...setting.value, next: [...setting.value.next, { connection: 'nobody', model: 'x' }] }, setting.change.number)
    expect(answer).toMatchObject({ status: 400, body: { error: { fields: [{ field: 'value.next.3.connection' }] } } })
    expect((await change({ ...setting.value, next: Array.from({ length: 10 }, (_, at) => ({ connection: 'house', model: `m-${at}` })) }, setting.change.number)).status).toBe(400)
  })

  test('a deployment gets its price from the list by the name that its vendor uses', async () => {
    const save = (value: object, replaces: number | null) => call(program, who.administrator, 'PUT', '/api/v1/areas/finance/settings/models.judge', { value, replaces, reason: 'Azure' })
    expect((await save({ connection: 'azure', model: 'house-name' }, null)).status).toBe(200)
    expect((await role('judge')).models).toMatchObject([{ model: 'house-name', knownAs: null, price: null, staysOut: 'no_price' }])
    expect((await save({ connection: 'azure', model: 'house-name', knownAs: 'gpt-4o-mini' }, (await role('judge')).setting.change.number)).status).toBe(200)
    expect((await role('judge')).models).toMatchObject([{ model: 'house-name', knownAs: 'gpt-4o-mini', price: { from: 'list' }, staysOut: null }])
  })

  test('two roles with the same model: one test holds for both, each has its own price, and a change of one leaves the other alone', async () => {
    const same = { connection: 'house', model: 'shared' }
    const save = async (name: string, value: object) => {
      const replaces = (await role(name))?.setting.change?.number ?? null
      expect((await call(program, who.administrator, 'PUT', `/api/v1/areas/finance/settings/models.${name}`, { value, replaces, reason: 'The same one' })).status).toBe(200)
    }
    await save('judge', { ...same, prices: { input: '1.00', output: '2.00' } })
    await save('simulated-user', { ...same, prices: { input: '0', output: '0' } })
    vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
    expect((await ask(same)).body.test.problem).toBeNull()
    const [judge, simulated] = [await role('judge'), await role('simulated-user')]
    expect(judge.models[0].test).toEqual(simulated.models[0].test)
    expect([judge, simulated].map(({ models }) => [models[0].price.input, models[0].staysOut])).toEqual([['1.00', null], ['0', null]])
    await save('judge', { ...same, model: 'another', prices: { input: '1.00', output: '2.00' } })
    expect((await role('judge')).models[0]).toMatchObject({ model: 'another', test: null })
    expect(await role('simulated-user')).toEqual(simulated)
  })

  test('how much a model reads and writes at once: what the settings say, and else the list', async () => {
    const save = async (value: object) => {
      const replaces = (await role('judge')).setting.change?.number ?? null
      expect((await call(program, who.administrator, 'PUT', '/api/v1/areas/finance/settings/models.judge', { value, replaces, reason: 'Its limits' })).status).toBe(200)
      return (await role('judge')).models[0].limits
    }
    const known = { connection: 'azure', model: 'house-name', knownAs: 'gpt-4o-mini' }
    const { listed } = await save(known)
    expect(listed).toEqual({ reads: expect.any(Number), writes: expect.any(Number) })
    expect(await save({ ...known, contextTokens: 32_000 })).toEqual({ reads: 32_000, writes: listed.writes, listed })
    expect(await save({ connection: 'house', model: 'x', maxOutputTokens: 2_000 })).toEqual({ reads: null, writes: 2_000, listed: null })
  })

  test('nobody but an administrator, and no key', async () => {
    const { setting } = await role()
    for (const by of [who.operator, who.auditor, who.builder]) expect((await change(setting.value, setting.change.number, by)).status).toBe(403)
    expect((await change(setting.value, setting.change.number, await addKey(program, 'finance', 'administrator'))).status).toBe(403)
    expect((await call(program, who.approver, 'GET', MODELS)).status).toBe(403)
    expect((await call(program, who.other, 'GET', MODELS)).status).toBe(404)
  })
})

describe('easy requests at a cheaper model', () => {
  const LARGE = { connection: 'house', model: 'large', prices: { input: '3.00', output: '15.00' } }
  const SMALL = { connection: 'house', model: 'small', prices: { input: '0.10', output: '0.40' } }
  const save = async (value: object, by = who.administrator) => call(program, by, 'PUT', MAIN, { value, replaces: (await role()).setting.change?.number ?? null, reason: 'Easy ones' })
  const why = async () => (await role()).levels.releases.map((one: { why: string | null }) => one.why)

  /** The same package once more, with tests in which the model for easy requests was wrong so often. */
  async function tested(wrong: number, sureFrom = 0.8): Promise<void> {
    const files = bookingFiles({ readers: 2 })
    const read = readPackage(files)
    if (!read.ok) throw new Error('The package is broken')
    const model = (name: string) => ({ name, version: null, values: { thinking: 'off' as const } })
    const part = madeUpPart(read.package.model, { main: 'large' }, new Date(), { models: { main: model('large') } })
    const results = part.results.map((one, at) => ({ ...one, costUsd: '0.004', ms: 400, ...(at < wrong && { result: 'failed' as const }) }))
    const levels = [{ role: 'main', models: { normal: model('large'), easy: model('small') }, sureFrom, requests: { easy: 7, normal: 2, hard: 0 }, firstRunAt: new Date(), lastRunAt: new Date(), results }]
    const releaseId = await installedRelease(program, { files, tested: { parts: [part], levels } })
    expect(await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'New' })).toMatchObject({ kind: 'active' })
  }

  test('a role without them has none, and one that is new works for nobody before its tests say so', async () => {
    expect((await role()).levels).toBeNull()
    expect((await save({ ...LARGE, levels: { easy: SMALL } })).status).toBe(200)
    const { levels, agentIds, agents, models } = await role()
    expect(models.map(({ model }: any) => model)).toEqual(['large'])
    expect(levels).toMatchObject({
      on: true, sureFrom: 0.8, mayFall: 1, notFor: [], hard: null, decides: null, needsTests: true,
      easy: { connection: 'house', model: 'small', price: { input: '0.10', output: '0.40', from: 'settings' }, staysOut: null, stopped: null, test: null, notFor: [] },
      month: { steps: { easy: 0, normal: 0, hard: 0 }, usd: '0', decidesUsd: '0', normalUsd: '0', savedUsd: '0' },
      releases: [{ package: 'bookings', why: 'not_tested', compared: null }],
    })
    expect(agentIds.length).toBeGreaterThan(1)
    expect(agents).toBe(agentIds.length)
  })

  test('tests with both models: the numbers stand side by side, and it works as long as the settings are those of the tests', async () => {
    await tested(0)
    const [release] = (await role()).levels.releases
    expect(release).toMatchObject({ package: 'bookings', why: null, message: null, compared: { without: { costUsd: 0.01, ms: 900 }, with: { costUsd: 0.004, ms: 400 }, steps: { easy: 7, normal: 2, hard: 0 } } })
    expect(release.compared.with).toMatchObject({ right: release.compared.without.right, tests: release.compared.without.tests })
    for (const [levels, expected] of [
      [{ easy: SMALL, sureFrom: 0.95 }, null], [{ easy: SMALL, sureFrom: 0.6 }, 'less_sure'], [{ easy: { ...SMALL, model: 'tiny' } }, 'other_model'], [{ easy: SMALL, hard: { ...SMALL, model: 'huge' } }, 'other_model'], [{ easy: SMALL, on: false }, null],
    ] as const) {
      expect((await save({ ...LARGE, levels })).status).toBe(200)
      expect([levels, await why()]).toEqual([levels, [expected]])
      // and below the role stands that its tests have to run again, with the button for it (found on the walk of #1968)
      expect((await role()).usedBy).toMatchObject([{ package: 'bookings', tests: { again: expected && { why: 'levels', was: null, message: null } } }])
    }
    // the values of the role belong to the tests too
    expect((await save({ ...LARGE, temperature: 0.9, levels: { easy: SMALL } })).status).toBe(200)
    expect(await why()).toEqual(['other_model'])
    expect((await role()).usedBy[0].tests.again).toMatchObject({ why: 'other_values' })
  })

  test('tests that went worse: a test that has to pass says no, whatever the area allows', async () => {
    expect((await save({ ...LARGE, levels: { easy: SMALL, mayFall: 100 } })).status).toBe(200)
    await tested(1)
    const [release] = (await role()).levels.releases
    expect(release).toMatchObject({ why: 'failed', message: expect.any(String) })
    expect(release.compared.with.right).toBe(release.compared.without.right - 1)
  })

  test('why no request can go there: no price, a stop, a label that its connection lacks', async () => {
    const { prices: _, ...free } = SMALL
    expect((await save({ ...LARGE, connection: 'cloud', levels: { easy: free, hard: { ...LARGE, model: 'huge' } } })).status).toBe(200)
    await program.runtime.store.inArea('finance', (tx) => addStop(tx, { id: 's-2', covers: 'model', target: 'huge', form: 'pause', reason: 'It costs too much.', by: who.operator.id, at: program.runtime.clock.now() }))
    const { levels } = await role()
    expect(levels).toMatchObject({ easy: { price: null, staysOut: 'no_price' }, hard: { staysOut: null, stopped: { by: 'Otto', reason: 'It costs too much.' } } })
    await t.owner`delete from stops where id = 's-2'`
  })

  test('what is not usable names its field, and the model of the role itself is no cheaper one', async () => {
    const wrong = async (levels: object) => (await save({ ...LARGE, levels })).body.error.fields.map(({ field }: any) => field)
    expect(await wrong({ easy: { ...SMALL, connection: 'nobody' } })).toEqual(['value.levels.easy.connection'])
    expect(await wrong({ easy: LARGE })).toEqual(['value.levels.easy'])
    expect(await wrong({ easy: SMALL, sureFrom: 0.4 })).toEqual(['value.levels.sureFrom'])
    expect(await wrong({ on: true })).toEqual(['value.levels.easy'])
  })

  test('what this month saved, in the time zone of the area, and nobody of another area sees any of it', async () => {
    const month = (at: string, saved: number) => t.owner`insert into model_levels (area_id, role, level, began, part, steps, calls, usd, normal_usd) values ('finance', 'main', 'easy', ${at}, 0, 3, 3, 1, ${1 + saved})`
    const now = program.runtime.clock.now()
    await month(now.toISOString(), 212.5)
    await month(new Date(now.getTime() - 40 * 86_400_000).toISOString(), 99)
    expect((await role()).levels.month).toEqual({ steps: { easy: 3, normal: 0, hard: 0 }, usd: '1', decidesUsd: '0', normalUsd: '213.5', savedUsd: '212.5' })
    await t.owner`delete from model_levels`
    expect((await call(program, who.other, 'GET', MODELS)).status).toBe(404)
    for (const by of [who.operator, who.auditor, who.builder]) expect((await save({ ...LARGE, levels: { easy: SMALL } }, by)).status).toBe(403)
  })
})

test('no key stands in an answer or in a line of the log', async () => {
  expect(JSON.stringify([await list(), t.lines])).not.toContain(KEY)
})
