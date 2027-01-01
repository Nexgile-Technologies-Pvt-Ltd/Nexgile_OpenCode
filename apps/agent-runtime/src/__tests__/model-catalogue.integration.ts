/**
 * The catalogue of the models through HTTP (MDL-4, #2032): what each model costs, can and says in the tests of the area, and what an area writes down about one.
 * With the real program, real releases and made-up vendors. `every-route` asks who may call each route.
 */
import { stateOfEnd } from '@nexgile/agent-runtime/models'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { madeUpPart, refundFiles } from '@nexgile/agent-runtime/releases/testing'
import { goodAtTheTest, MADE_UP_USAGE, type MadeUpVendors, startVendors } from '@nexgile/agent-runtime/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, RELEASE_KEY, settingsError, type TestInstallation, withFeatures } from './test-program.ts'

const KEY = 'MARKER-5e31'
const CATALOGUE = '/api/v1/areas/finance/models/catalogue'
const SETTINGS = '/api/v1/areas/finance/settings'
const PRICES = 'prices: { input: "3.00", output: "15.00" }'
const settings = (vendors: MadeUpVendors) => `models:
  connections:
    claude: { kind: anthropic, address: 'https://api.anthropic.com', key: { env: CLOUD_KEY }, labels: [eu] }
    house: { kind: openai-compatible, address: '${vendors.address}/v1/secret-path', key: none, labels: [eu] }
    far: { kind: amazon-bedrock, region: eu-central-1, access: machine }
    azure: { kind: azure-openai, address: 'https://made-up.example.test', key: { env: CLOUD_KEY } }
    here: { kind: on-this-machine, folder: /made-up }
  areas:
    finance:
      main:
        connection: house
        model: large
        ${PRICES}
        next:
          - { connection: claude, model: claude-opus-4-5 }
          - { connection: far, model: eu.anthropic.claude-sonnet-4-5-20250929-v1:0 }
          - { connection: house, model: without-price }
        levels: { on: true, easy: { connection: house, model: large-2, prices: { input: "0.30", output: "1.50" } } }
      judge: { connection: house, model: large, prices: { input: "4.00", output: "16.00" } }
      small: { connection: azure, model: our-deployment, knownAs: gpt-4o-mini }
      embedding: { connection: here, model: granite-embedding-311m-multilingual-r2 }
`
let vendors: MadeUpVendors
let t: TestInstallation
let program: Program
let who: Record<'administrator' | 'second' | 'operator' | 'auditor' | 'builder' | 'approver' | 'other', TestCaller>

beforeAll(async () => {
  vendors = await startVendors()
  const ledgerly = `    connections:\n      ledgerly: { kind: http, settings: { url: "${vendors.address}/ledgerly", sign_in: none } }\n    roles:\n`
  t = await createInstallation((text) => withFeatures('models', 'settings', 'knowledge')(text).replaceAll('    roles:\n', ledgerly) + settings(vendors))
  t.env.CLOUD_KEY = KEY
  program = await t.start({ parts: () => [], env: { CLOUD_KEY: KEY } })
  const person = (name: string, area: string, role: string) => addPerson(program, name, { [area]: [role] })
  who = {
    administrator: await person('Ada', 'finance', 'administrator'), second: await person('Max', 'finance', 'administrator'), operator: await person('Otto', 'finance', 'operator'), auditor: await person('Aud', 'finance', 'auditor'),
    builder: await person('Bill', 'finance', 'builder'), approver: await person('App', 'finance', 'approver'), other: await person('Sue', 'sales', 'administrator'),
  }
}, 30_000)
afterAll(async () => {
  await t?.drop()
  await vendors?.close()
})
beforeEach(() => vendors.reset())

const catalogue = async (by: TestCaller = who.auditor) => {
  const { status, body } = await call(program, by, 'GET', CATALOGUE)
  expect(status).toBe(200)
  return body
}
const entryOf = async (connection: string, model: string) => (await catalogue()).models.find((one: { connection: string; model: string }) => one.connection === connection && one.model === model)
/** A role as the page of the models has it for a change. */
const settingOf = async (role: string) => (await call(program, who.auditor, 'GET', '/api/v1/areas/finance/models')).body.roles.find((one: { role: string }) => one.role === role).setting
const put = (name: string, value: unknown, more: object = {}, by = who.administrator) => call(program, by, 'PUT', `${SETTINGS}/${name}`, { value, replaces: null, reason: 'Our contract says so', ...more })
/** What a call with this role costs, from the program itself. */
async function costOfCall(role: string): Promise<string | null> {
  vendors.plan({ kind: 'text', text: ['Hello.'] })
  const answer = await program.runtime.models.call({ areaId: 'finance', releaseDigest: 'made-up', role, instructions: 'You answer.', messages: [{ role: 'user', text: 'Hello' }], tools: [], maxOutputTokens: 100 })
  if (answer.kind !== 'answer') throw new Error(JSON.stringify(answer))
  return answer.costUsd
}

describe('every model that the connections lead to', () => {
  test('no model in use is without an entry, those in use come first, and nothing secret is there', async () => {
    const [found, { body: page }] = [await catalogue(), await call(program, who.auditor, 'GET', '/api/v1/areas/finance/models')]
    const has = new Set(found.models.map(({ connection, model }: { connection: string; model: string }) => `${connection}/${model}`))
    const used = page.roles.flatMap(({ models, levels }: any) => [...models, ...(levels ? [levels.easy, levels.hard, levels.decides].filter(Boolean) : [])]).map(({ connection, model }: any) => `${connection}/${model}`)
    expect(used).toHaveLength(8)
    expect(used.filter((one: string) => !has.has(one))).toEqual([])
    expect(found.models.slice(0, 7).map(({ usedIn }: { usedIn: unknown[] }) => usedIn.length > 0)).toEqual(Array(7).fill(true))
    expect(found.models[7].usedIn).toEqual([])
    expect(found).toMatchObject({ timeZone: 'Europe/Berlin', canChange: true, reports: 0, more: 0, agents: [] })
    expect(found.connections.map(({ name, at }: any) => [name, at])).toEqual([['claude', 'api.anthropic.com'], ['house', new URL(vendors.address).host], ['far', 'eu-central-1'], ['azure', 'made-up.example.test'], ['here', null]])
    expect(JSON.stringify(found)).not.toMatch(/secret-path|MARKER|CLOUD_KEY/)
    // each name stands there once at its connection
    expect(has.size).toBe(found.models.length)
  })

  test('the price is the one with which a call counts, role by role', async () => {
    const large = await entryOf('house', 'large')
    expect(large).toMatchObject({ title: null, price: null, listed: null, tools: null, pictures: null, streams: null, ends: null, headline: null, results: [], facts: null, notAllowed: null })
    expect(large.usedIn).toEqual([
      { role: 'main', as: 'first', price: { input: '3.00', output: '15.00', from: 'settings', changed: null } }, { role: 'judge', as: 'first', price: { input: '4.00', output: '16.00', from: 'settings', changed: null } },
    ])
    const { input, output, cacheRead = 0 } = MADE_UP_USAGE
    const cost = (price: { input: string; output: string }) => ((input + cacheRead) * Number(price.input) + output * Number(price.output)) / 1_000_000
    for (const { role, price } of large.usedIn) expect(Number(await costOfCall(role))).toBeCloseTo(cost(price), 9)
    expect((await entryOf('house', 'large-2')).usedIn).toEqual([{ role: 'main', as: 'easy', price: { input: '0.30', output: '1.50', from: 'settings', changed: null } }])
    // of our own network, and nobody has said a price
    expect(await entryOf('house', 'without-price')).toMatchObject({ price: null, usedIn: [{ role: 'main', as: 'next', price: null }] })
  })

  test('from the list: price, sizes, what it can, the region and its end', async () => {
    const opus = await entryOf('claude', 'claude-opus-4-5')
    expect(opus).toMatchObject({
      title: expect.stringContaining('Claude Opus 4.5'), price: { from: 'list', changed: null }, reads: expect.any(Number), answers: expect.any(Number), tools: { yes: true, from: 'list' }, pictures: { yes: true, from: 'list' },
      streams: { yes: true, from: 'list' }, profile: null, ends: { day: '2027-01-22', isFixed: true, instead: 'claude-opus-5-6', from: 'list' }, usedIn: [{ role: 'main', as: 'next' }],
    })
    expect(opus.price).toEqual(opus.usedIn[0].price)
    expect(opus.listed).toEqual({ input: opus.price.input, output: opus.price.output })
    expect(opus.ends.state).toBe(stateOfEnd({ day: '2027-01-22', isFixed: true, instead: null }, (await catalogue()).today)!)
    expect(await entryOf('far', 'eu.anthropic.claude-sonnet-4-5-20250929-v1:0')).toMatchObject({ profile: 'eu', usedIn: [{ role: 'main', as: 'next' }] })
    expect(await entryOf('azure', 'our-deployment')).toMatchObject({ knownAs: 'gpt-4o-mini', price: { from: 'list' }, usedIn: [{ role: 'small' }] })
    expect(await entryOf('here', 'granite-embedding-311m-multilingual-r2')).toMatchObject({ writes: 'vectors', price: null, usedIn: [{ role: 'embedding', price: null }] })
    // a model that nobody uses can be chosen too
    expect(await entryOf('claude', 'claude-opus-5-6')).toMatchObject({ usedIn: [], price: { from: 'list' } })
  })

  test('what the last test of the model has seen counts more than the list', async () => {
    vendors.otherwise = (request) => goodAtTheTest(request) ?? { kind: 'text' }
    const { status } = await call(program, who.administrator, 'POST', '/api/v1/areas/finance/models/test', { connection: 'house', model: 'large', prices: { input: '3.00', output: '15.00' }, thinking: 'off' })
    expect(status).toBe(200)
    expect(await entryOf('house', 'large')).toMatchObject({ tools: { yes: true, from: 'test' }, pictures: { yes: true, from: 'test' }, streams: { from: 'test' } })
  })

  test('the rules of the organisation: such a model is there and says so', async () => {
    const by = { kind: 'server', name: 'Otto' } as const
    expect(await program.runtime.organizationRules.take(await rulesFile(RELEASE_KEY.signer, 1, { models: { names: ['claude-*', 'large'], labels: ['eu'] } }), by)).toMatchObject({ kind: 'taken' })
    try {
      const why = async (connection: string, model: string) => (await entryOf(connection, model)).notAllowed
      expect([await why('claude', 'claude-opus-4-5'), await why('house', 'large'), await why('house', 'large-2'), await why('azure', 'our-deployment'), await why('here', 'granite-embedding-311m-multilingual-r2')]).toEqual([null, null, { labels: [], makers: [], places: [] }, { labels: [], makers: [], places: [] }, null])
      // and whoever gives it to a role all the same is refused
      const refused = async (value: object) => {
        const { status, body } = await put('models.extra', value)
        return [status, JSON.stringify(body).includes('rules of the organisation')]
      }
      const price = { prices: { input: '1', output: '2' } }
      expect(await refused({ connection: 'house', model: 'large-2', ...price })).toEqual([400, true])
      expect(await refused({ connection: 'house', model: 'large', ...price, next: [{ connection: 'azure', model: 'large', ...price }] })).toEqual([400, true])
      expect(await refused({ connection: 'house', model: 'large', ...price, levels: { on: false, easy: { connection: 'far', model: 'claude-x', ...price } } })).toEqual([400, true])
      // a role that had such a model before the rules came can still change something else, but it gets no second one
      const { value } = await settingOf('small')
      expect((await put('models.small', { ...value, temperature: 0.3 })).status).toBe(200)
      expect(await put('models.small', { ...value, model: 'another-deployment' }, { replaces: (await settingOf('small')).change.number })).toMatchObject({ status: 400 })
    } finally {
      await program.runtime.organizationRules.end(by, 'The test is over')
    }
    expect((await entryOf('house', 'large-2')).notAllowed).toBeNull()
  })
})

describe('what the area writes down', () => {
  test('a price, sizes and an end: every role without its own takes them, a call counts with them, and the page says who wrote them and when', async () => {
    const value = { connection: 'house', model: 'without-price', prices: { input: '0.10', output: '0.20' }, contextTokens: 32_000, maxOutputTokens: 4_000, sees: true, tools: false, streams: true, ends: '2027-02-01', instead: 'large' }
    const saved = await put('modelFacts.our-small-one', value)
    expect([saved.status, saved.body]).toEqual([200, expect.objectContaining({ number: expect.any(Number) })])
    const price = { input: '0.10', output: '0.20', from: 'settings', changed: { at: expect.any(String), by: { id: expect.any(String), name: 'Ada' } } }
    expect(await entryOf('house', 'without-price')).toMatchObject({
      price, listed: null, reads: 32_000, answers: 4_000, tools: { yes: false, from: 'settings' }, pictures: { yes: true, from: 'settings' }, streams: { yes: true, from: 'settings' },
      ends: { day: '2027-02-01', isFixed: true, instead: 'large', from: 'settings' }, usedIn: [{ role: 'main', as: 'next', price }], facts: { key: 'our-small-one', isOfFile: false, isLocked: false, change: saved.body.number, waits: null },
    })
    // the page of the roles and a role that works with it say the same
    const { roles } = (await call(program, who.auditor, 'GET', '/api/v1/areas/finance/models')).body
    expect(roles.find(({ role }: any) => role === 'main').models[3]).toMatchObject({ model: 'without-price', price, limits: { reads: 32_000, writes: 4_000 }, sees: { pictures: true, from: 'settings' } })
    expect((await put('models.other', { connection: 'house', model: 'without-price' })).status).toBe(200)
    expect(Number(await costOfCall('other'))).toBeCloseTo((1_000 * 0.1 + 25 * 0.2) / 1_000_000, 12)
    // nothing of it was saved into the role
    expect((await settingOf('other')).value).toEqual({ connection: 'house', model: 'without-price', thinking: 'off' })
    // a role with a price of its own keeps it
    expect((await put('modelFacts.large', { connection: 'house', model: 'large', prices: { input: '1.00', output: '2.00' } })).status).toBe(200)
    expect(await entryOf('house', 'large')).toMatchObject({ price: { input: '1.00', output: '2.00' }, usedIn: [{ role: 'main', price: { input: '3.00' } }, { role: 'judge', price: { input: '4.00' } }] })
  })

  test('nobody overwrites the other in silence, and without the entry the list counts again', async () => {
    const { facts } = await entryOf('house', 'large')
    const value = { connection: 'house', model: 'large', prices: { input: '1.50', output: '2.00' } }
    expect(await put('modelFacts.large', value, { replaces: null }, who.second)).toMatchObject({ status: 409 })
    const next = await put('modelFacts.large', value, { replaces: facts.change }, who.second)
    expect(next.status).toBe(200)
    expect((await entryOf('house', 'large')).price).toMatchObject({ input: '1.50', changed: { by: { name: 'Max' } } })
    expect((await call(program, who.administrator, 'POST', `${SETTINGS}/modelFacts.large/back`, { to: 0, replaces: next.body.number, reason: 'No contract' })).status).toBe(200)
    expect(await entryOf('house', 'large')).toMatchObject({ price: null, facts: null })
  })

  const wrong: Array<[string, string, unknown, string]> = [
    ['says nothing', 'x', { connection: 'house', model: 'large' }, 'says nothing about the model'],
    ['a connection that is not there', 'x', { connection: 'nowhere', model: 'large', tools: true }, 'connection'],
    ['a second entry about one model', 'x', { connection: 'house', model: 'without-price', tools: true }, 'our-small-one'],
    ['an unknown field', 'x', { connection: 'house', model: 'large', region: 'eu', tools: true }, 'region'],
    ['no day', 'x', { connection: 'house', model: 'large', ends: '1 February' }, '2027-01-22'],
    ['a price below zero', 'x', { connection: 'house', model: 'large', prices: { input: '-1', output: '2' } }, 'prices'],
    ['a name with a dot', 'X.Y', { connection: 'house', model: 'large', tools: true }, ''],
    ['a text', 'x', 'large', ''],
  ]
  test.each(wrong)('refuses: %s', async (_, key, value, says) => {
    const answer = await put(`modelFacts.${key}`, value)
    expect([400, 404]).toContain(answer.status)
    expect(JSON.stringify(answer.body)).toContain(says)
  })

  test('only an administrator, and only of this area', async () => {
    const value = { connection: 'house', model: 'large', tools: true }
    for (const by of [who.operator, who.auditor, who.builder, who.approver]) expect((await put('modelFacts.large', value, {}, by)).status).toBe(403)
    expect((await put('modelFacts.large', value, {}, who.other)).status).toBe(404)
    for (const by of [who.administrator, who.operator, who.auditor, who.builder]) await catalogue(by)
    expect((await call(program, who.approver, 'GET', CATALOGUE)).status).toBe(403)
    expect((await call(program, who.other, 'GET', CATALOGUE)).status).toBe(404)
    // the other area has none of it
    const { models } = (await call(program, who.other, 'GET', '/api/v1/areas/sales/models/catalogue')).body
    expect(models.some(({ model, facts }: any) => model === 'without-price' || facts !== null)).toBe(false)
  })
})

describe('the tests of the area', () => {
  test('beside each model: which part of the tests was right, by package and agent, with cost and time; two versions of one name stand apart', async () => {
    const files = refundFiles()
    const read = readPackage(files)
    if (!read.ok) throw new Error('The example package is broken')
    const pkg = read.package.model as Parameters<typeof madeUpPart>[0] & { agents: Record<string, unknown> }
    const at = new Date(Date.now() - 3_600_000)
    const part = (name: string, version: string | null, more = {}) => madeUpPart(pkg, { main: name }, at, { models: { main: { name, version } }, ...more })
    const good = part('large', '2026-11-01')
    const oneWrong = part('large', '2026-12-01', { reserveFor: 'main' })
    const first = await installedRelease(program, { files, tested: { parts: [good] } })
    const results = part('claude-opus-4-5', null).results.map((run, index) => (index === 0 ? { ...run, result: 'failed' as const, costUsd: '0.04' } : run))
    const second = await installedRelease(program, { files, tested: { parts: [part('large', '2026-12-01'), part('claude-opus-4-5', null, { reserveFor: 'main', results })], madeAt: new Date(Date.now() - 1_000) } })
    expect(oneWrong.reserveFor).toBe('main')
    const tests = Object.keys(pkg.tests).length
    const large = await entryOf('house', 'large')
    expect(large.headline).toEqual({ tests, right: tests, packages: 1, isPart: false })
    expect(large.results.map(({ release, version, as, role, isActive }: any) => [release, version, as, role, isActive])).toEqual([[second, '2026-12-01', 'role', 'main', false], [first, '2026-11-01', 'role', 'main', false]])
    expect(large.results[0]).toMatchObject({ package: 'refund', numbers: { tests, right: tests, runs: tests * 3, costUsd: 0.01, ms: 900 }, agents: [{ id: Object.keys(pkg.agents)[0], numbers: { ms: 900 } }] })
    const opus = await entryOf('claude', 'claude-opus-4-5')
    expect(opus.headline).toEqual({ tests, right: tests - 1, packages: 1, isPart: false })
    expect(opus.results).toMatchObject([{ as: 'reserve', release: second }])
    expect(opus.results[0].numbers.costUsd).toBeCloseTo((0.04 + 0.01 * (tests * 3 - 1)) / (tests * 3))
    // one without a test is not wrong: it has no number at all
    expect((await entryOf('house', 'large-2')).headline).toBeNull()
    expect((await catalogue()).reports).toBe(2)
    expect((await call(program, who.other, 'GET', '/api/v1/areas/sales/models/catalogue')).body).toMatchObject({ reports: 0 })
  })

  test('for whom somebody chooses: the agents of the active releases, and what their models have to have', async () => {
    expect((await catalogue()).agents).toEqual([])
    const files = refundFiles()
    const read = readPackage(files)
    const agent = Object.keys((read.ok && read.package.model.agents) || {})[0]!
    const release = await installedRelease(program, { files, models: { main: 'large' } })
    await program.runtime.releases.activate({ areaId: 'finance', releaseId: release, actor: { kind: 'person', id: 'mia' }, reason: 'New' })
    expect((await catalogue()).agents).toMatchObject([{ package: 'refund', id: agent, role: 'main', tools: true, labels: [], talks: false }])
  })
})

describe('a model that no role has any more', () => {
  test('stays there with what its last role said of it, and says where it worked', async () => {
    const give = async (value: object | null) => {
      const change = (await settingOf('small')).change?.number ?? null
      return value === null ? call(program, who.administrator, 'POST', `${SETTINGS}/models.small/back`, { to: 0, replaces: change, reason: 'As before' }) : put('models.small', value, { replaces: change })
    }
    const works = async (connection: string, model: string) => {
      const { usedIn, before } = await entryOf(connection, model)
      return [usedIn.map(({ role }: { role: string }) => role), before?.roles ?? []]
    }
    expect(await works('azure', 'our-deployment')).toEqual([['small'], []])
    expect((await give({ connection: 'house', model: 'ours-2', prices: { input: '0.40', output: '0.80' }, contextTokens: 40_000, sees: true })).status).toBe(200)
    // of the settings file: the name of the vendor and the price of the list are still known
    expect(await entryOf('azure', 'our-deployment')).toMatchObject({ knownAs: 'gpt-4o-mini', usedIn: [], before: { roles: ['small'], said: {} }, price: { from: 'list' } })
    expect((await give({ connection: 'house', model: 'ours-2', prices: { input: '0.50', output: '0.80' }, contextTokens: 40_000, sees: true })).status).toBe(200)
    expect(await works('house', 'ours-2')).toEqual([['small'], []])
    expect((await give({ connection: 'house', model: 'ours-3', prices: { input: '0.10', output: '0.20' } })).status).toBe(200)
    // of a change: the last price that counted, not the first
    expect(await entryOf('house', 'ours-2')).toMatchObject({ usedIn: [], before: { roles: ['small'], said: { prices: { input: '0.50', output: '0.80' }, contextTokens: 40_000, sees: true } }, price: { input: '0.50', output: '0.80' }, reads: 40_000, pictures: { yes: true, from: 'settings' }, facts: null })
    // what the area says itself holds in every role, so the last role does not say it again
    expect((await put('modelFacts.ours-2', { connection: 'house', model: 'ours-2', prices: { input: '0.60', output: '0.90' } })).status).toBe(200)
    const { price, before } = await entryOf('house', 'ours-2')
    expect([price.input, before.said]).toEqual(['0.60', { contextTokens: 40_000, sees: true }])
    expect((await give(null)).status).toBe(200)
    expect(await works('azure', 'our-deployment')).toEqual([['small'], []])
    expect(await works('house', 'ours-3')).toEqual([[], ['small']])
    // a model of the search stays one of the search, and another area hears nothing of it
    expect((await entryOf('here', 'granite-embedding-311m-multilingual-r2')).writes).toBe('vectors')
    const { models } = (await call(program, who.other, 'GET', '/api/v1/areas/sales/models/catalogue')).body
    expect(models.filter(({ model, before }: { model: string; before: object | null }) => model.startsWith('ours') || before !== null)).toEqual([])
  })
})

describe('the settings file', () => {
  test('names what it knows of a model, and says what is wrong', async () => {
    const own = await createInstallation((text) => withFeatures('models', 'settings')(text).replace('    roles:\n', '    modelFacts:\n      large: { connection: house, model: large, prices: { input: "7", output: "8" }, ends: 2027-02-01 }\n    roles:\n') + settings(vendors))
    try {
      own.env.CLOUD_KEY = KEY
      const second = await own.start({ parts: () => [], env: { CLOUD_KEY: KEY } })
      const ada = await addPerson(second, 'Ada', { finance: ['administrator'] })
      const { models } = (await call(second, ada, 'GET', CATALOGUE)).body
      expect(models.find(({ model }: any) => model === 'large')).toMatchObject({ price: { input: '7', output: '8', from: 'settings', changed: null }, ends: { day: '2027-02-01', from: 'settings' }, facts: { key: 'large', isOfFile: true, change: null } })
    } finally {
      await own.drop()
    }
  }, 30_000)

  const problems: Array<[string, string, string]> = [
    ['the part is off', 'large: { connection: house, model: large, tools: true }', 'is off in this area'],
    ['a connection that is not there', 'large: { connection: nowhere, model: large, tools: true }', 'there is no connection "nowhere"'],
    ['one model twice', 'large: { connection: house, model: large, tools: true }\n      again: { connection: house, model: large, sees: true }', 'is about the same model as "large"'],
  ]
  test.each(problems)('%s', async (name, facts, says) => {
    const change = (text: string) => (name === 'the part is off' ? text : withFeatures('models')(text)).replace('    roles:\n', `    modelFacts:\n      ${facts}\n    roles:\n`) + settings(vendors)
    expect(await settingsError(createInstallation(change).then((own) => own.start({ parts: () => [], env: { CLOUD_KEY: KEY } }).finally(() => own.drop())))).toContain(says)
  })
})
