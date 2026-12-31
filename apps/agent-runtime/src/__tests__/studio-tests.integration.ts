/**
 * The tests of a draft that somebody starts in Studio (#1470): a made-up Studio orders them from the running program, which starts itself a
 * second time for them. The model follows a script, and the business system makes a world for each test. What comes back, that nothing of it
 * is beside the real work, and that nothing is left over.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { testKey, testRelease } from '@nexgile/agent-runtime/releases/testing'
import { listAreas, sha256 } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { digestPackage, packPackage } from '@nexgile/agent-spec/release'
import type { StudioLinkAnswer, StudioLinkJudgedRuns, StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import { readReport, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { parse } from 'yaml'
import { DEV_LEDGERLY, type FakeBusiness, startFakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { besideWork } from '../package-tests/beside-work.ts'
import { readsLetters, type Script, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { readSettings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const TESTS = ['small-refund', 'large-refund']
type Files = Map<string, string>
type Order = Extract<StudioLinkOrder, { do: 'tests' }>
/** The example with two of its tests. */
function files(change: (files: Files) => void = () => {}): Files {
  const all: Files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(EXAMPLE, file), 'utf8')]))
  for (const file of all.keys()) if (file.startsWith('tests/') && !TESTS.includes(file.slice('tests/'.length, -'.yaml'.length))) all.delete(file)
  change(all)
  return all
}
const bytes = (all: Files) => new Map([...all].map(([path, text]) => [path, new TextEncoder().encode(text)]))
function packed(all = files()): Uint8Array {
  const pack = packPackage(bytes(all))
  if (!pack.ok) throw new Error(JSON.stringify(pack.problems))
  return pack.archive
}
const without = (path: string, part: string) => (all: Files) => {
  const text = all.get(path)!
  if (!text.includes(part)) throw new Error(`${path} has no ${part}`)
  all.set(path, text.replace(part, ''))
}

/** It reads letters. The Runtime itself asks the second model of a role now and then whether it is there. */
const script: Script = (asked) => (asked.asked[0]?.includes('<data-') ? readsLetters(asked) : { says: 'Yes.' })
let t: TestInstallation
let business: FakeBusiness
let model: ScriptedModelServer
let studio: MadeUpStudio
let server: ReturnType<MadeUpStudio['serve']>
let postgres: SQL
let program: Program
const env = () => ({ ...t.env, LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk })
/** The settings of a file, as the program has them: it gives its path to the one that runs the tests. */
function settings(change: (text: string) => string = (text) => text) {
  let text = ''
  t.settings((sound) => (text = change(sound)))
  const file = join(t.folder, `runtime-${crypto.randomUUID()}.yaml`)
  writeFileSync(file, text)
  return readSettings(file, env())
}
const start = async (own = settings()) => (program = await t.start({ env: env(), stopMs: 60_000 }, own))
const databases = async () => ((await postgres`select datname as name from pg_database where datname like 'nexgile_tests_%'`) as Array<{ name: string }>).map(({ name }) => name)
const folders = () => readdirSync(tmpdir()).filter((name) => /^nexgile-(?:tests|order)-/.test(name))
const worlds = async () => ((await (await fetch(`${business.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length
const nothingIsLeft = async () => {
  expect({ databases: await databases(), folders: folders(), worlds: await worlds(), calls: business.calls }).toEqual({ databases: [], folders: [], worlds: 0, calls: [] })
}

/** The temporary folder is one of its own, because other tests leave theirs behind. */
const { TMPDIR } = process.env
beforeAll(async () => {
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'nexgile-studio-tests-'))
  studio = new MadeUpStudio(systemClock)
  server = studio.serve()
  business = await startFakeBusiness({ port: 0 })
  model = startScriptedModel()
  model.script = script
  postgres = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const ledgerly = (more: string) => `{ kind: http, settings: { url: "${business.urls.ledgerly}", sign_in: { header: X-Api-Key } }, secret: ${more} }`
  const area = (id: string, connection: string) => `
  ${id}:
    name: ${id}
    timeZone: Europe/Berlin
    forTests: true
    roles: { administrator: { people: [owner@acme.test] } }
    connections: { ledgerly: ${connection} }`
  const world = `test: { worlds: "${business.url}/_dev/worlds", system: ledgerly }`
  // as for real work, with a secret that an administrator gave: nothing here is for tests
  const signIn = `{ authorize_url: "${business.url}/login", token_url: "${business.url}/token", client_id: acme, scope: Sites.Read.All }`
  const handbook = `{ kind: sharepoint, settings: { sites: ["https://acme.sharepoint.com/sites/handbook"], url: "${business.url}/microsoft", sign_in: { person: ${signIn} } }, secret: stored }`
  t = await createInstallation((text) => `${text.replace('https://studio.example.com', `${server.url}\n  orders: [releases, tests]\n  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_OWNER_URL } }`)}${area('try-out', `${ledgerly(`{ env: LEDGERLY_KEY }, ${world}`)}, handbook: ${handbook}`)}${area('stored', ledgerly(`stored, ${world}`))}${area('real-system', ledgerly('{ env: LEDGERLY_KEY }'))}${area('two-models', ledgerly(`{ env: LEDGERLY_KEY }, ${world}`))}
    features: [models]${area('saved', ledgerly(`{ env: LEDGERLY_KEY }, ${world}`))}
    features: [models, settings]
    connectionHosts: [127.0.0.1]
network: { noProxy: [127.0.0.1] }
models:
  exchangeRates: { EUR: "1.10" }
  connections: { made-up: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas:
${['try-out', 'stored', 'real-system', 'saved'].map((id) => `    ${id}: { main: { connection: made-up, model: made-up-1, prices: { input: "1.00", output: "2.00" } } }`).join('\n')}
    two-models: { main: { connection: made-up, model: made-up-1, prices: { input: "1.00", output: "2.00" }, next: [{ connection: made-up, model: made-up-2, prices: { input: "3.00", output: "4.00" } }] } }
releases:
  keys:
    - { name: Test, publicKey: { file: ./release-key.pem } }
`)
  const beside = (url: string) => Object.assign(new URL(url), { pathname: '/postgres' }).href
  Object.assign(t.env, { TESTS_URL: beside(t.env.DB_URL!), TESTS_OWNER_URL: beside(t.env.DB_OWNER_URL!) })
  await start()
  studio.codes.set('1111-BBBB-CCCC-DDDD', 'Acme GmbH')
  expect(await studioCommand(readStudioCommand(['pair', '--code', '1111-BBBB-CCCC-DDDD'])!, settings(), { out: () => {}, err: (text) => console.error(text) }, env())).toBe(0)
  await until('it is connected', () => studio.open === 1)
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([model?.stop(), business?.stop(), server?.stop(), postgres?.close()])
  rmSync(process.env.TMPDIR!, { recursive: true, force: true })
  if (TMPDIR === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = TMPDIR
}, 60_000)
beforeEach(() => {
  Object.assign(model, { script, refuses: null, calls: 0 })
  t.lines.length = 0
})
afterEach(nothingIsLeft)

const order = (more: Partial<Order> = {}, draft = packed()) => studio.order({ do: 'tests', id: crypto.randomUUID(), link: 1, area: 'try-out', tests: null, times: 3, ...more }, draft)
const answerOf = async (id: string): Promise<StudioLinkAnswer> => {
  await until('the answer is there', () => studio.answers.has(id), 60_000)
  return studio.answers.get(id)!.at(-1)!
}
async function reportOf(id: string): Promise<TestReportFile> {
  const answer = await answerOf(id)
  if (!('result' in answer)) throw new Error(JSON.stringify(answer))
  const read = readReport(new TextEncoder().encode(answer.result.report as string))
  if (!read.ok) throw new Error(read.message)
  return read.report
}
const why = async (id: string) => {
  const answer = await answerOf(id)
  return 'failed' in answer ? [answer.failed, answer.message] : answer
}
const said = (event: string) => t.lines.filter((line) => line.event === event)

test('what they run with has nothing of the real work: no key of it, no area beside theirs, nobody who signs in, no mail and no Studio', async () => {
  const real = settings()
  const has = { ...real, signIn: 'real', mail: 'real', record: { copies: 'real' }, telemetry: { record: 'real', openTelemetry: 'real' } } as unknown as typeof real
  const folder = mkdtempSync(join(tmpdir(), 'beside-'))
  const beside = await besideWork(has, 'try-out', folder)
  const own = beside.settings
  expect(own).toMatchObject({ signIn: null, mail: null, studio: null, record: { copies: null }, telemetry: { record: null, openTelemetry: null }, listen: { host: '127.0.0.1', port: 0 }, objects: { kind: 'folder', folder: join(folder, 'objects') }, development: { people: [] } })
  expect(own.areas.map(({ id }) => id)).toEqual(['try-out'])
  expect([own.database.url, own.database.ownerUrl].map((url) => new URL(url!).pathname)).toEqual(Array(2).fill(expect.stringMatching(/^\/nexgile_tests_/)))
  expect(await databases()).toHaveLength(1)
  expect(JSON.stringify(own)).not.toContain('"real"')
  expect(Bun.deepEquals(own.encryptionKeys, real.encryptionKeys)).toBe(false)
  await beside.close()
  rmSync(folder, { recursive: true })
  await expect(besideWork(real, 'nowhere', folder)).rejects.toThrow('This Runtime has no area "nowhere".')
  const areas = real.areas.map((area) => ({ ...area, forTests: false }))
  await expect(besideWork({ ...real, areas }, 'try-out', folder)).rejects.toThrow('The area "try-out" is for real work.')
  const worker = { ...real.areas[0]!.connections[0], name: 'shop', kind: 'worker', test: true } as never
  await expect(besideWork({ ...real, areas: real.areas.map((area) => ({ ...area, connections: [...area.connections, worker] })) }, 'try-out', folder)).rejects.toThrow('The connection "shop" of the area "try-out" leads to a worker, and no worker comes to tests that somebody starts in Studio.')
  await expect(besideWork({ ...real, studio: { ...real.studio!, testDatabase: null } }, 'try-out', folder)).rejects.toThrow('have no "studio.testDatabase"')
})

describe('the tests of a draft', () => {
  test('run three times each, with the locked cases and with the release before, and their report goes to Studio', async () => {
    expect(studio.asked.at(-1)!.takes).toEqual(['releases', 'tests'])
    const key = await testKey('Studio')
    const digestOf = async (all: Files) => {
      const digest = await digestPackage(bytes(all))
      return digest.ok ? digest.digest : ''
    }
    // a signed file, as Studio has them
    const old = await testRelease(key, { files: bytes(files()), version: '0.9.0' })
    const before = { version: '0.9.0', digest: await digestOf(files((all) => all.set('agent-package.yaml', all.get('agent-package.yaml')!.replace(/^version: .*$/m, 'version: "0.9.0"')))), file: { digest: sha256(old), bytes: old.length } }
    studio.files.set(before.digest, old)
    const locked = { ...(parse(files().get('tests/small-refund.yaml')!) as object), id: 'secret-case', title: 'Nobody who writes the agent may know this' }

    const id = order({ locked: [locked], before })
    const report = await reportOf(id)
    expect(report).toMatchObject({ result: 'passed', package: { name: 'refund', digest: await digestOf(files()) }, test_set: { cases: 3, locked: 1 }, made_by: 'nexgile-studio', program: { name: 'agent-runtime' } })
    const [part] = report.parts
    for (const { cases } of [part!, part!.before!]) expect(cases.map(({ id, runs }) => [id, runs.length])).toEqual([['large-refund', 3], ['small-refund', 3], ['#1', 3]])
    expect(part).toMatchObject({ models: { main: { name: 'made-up-1' } }, before: { version: '0.9.0', digest: before.digest } })
    expect(JSON.stringify(studio.answers.get(id))).not.toMatch(/secret-case|Nobody who writes/)
    expect(said('studio_tests_ended')).toMatchObject([{ order: id, area: 'try-out', code: 0, runs: 18 }])
    // nothing of it was in the Runtime with the real work
    const store = program.runtime.store
    expect((await store.asAdministrator(listAreas)).map(({ id: area }) => area).toSorted()).toEqual(['finance', 'real-system', 'sales', 'saved', 'stored', 'try-out', 'two-models'])
    expect((await t.owner`select count(*)::int as n from runs`)[0].n).toBe(0)
    expect(studio.answers.get(id)).toHaveLength(1)
  }, 90_000)

  test('for one model alone: the second one of its role does not run them too (BLD-2)', async () => {
    const both = await reportOf(order({ area: 'two-models', times: 1 }))
    expect(both.parts.map(({ reserve_for: of, models }) => [of, Object.values(models).map(({ name }) => name)])).toEqual([[null, ['made-up-1']], ['main', ['made-up-2']]])
    const one = await reportOf(order({ area: 'two-models', times: 1, alone: true }))
    expect(one.parts.map(({ models, cases }) => [Object.values(models).map(({ name }) => name), cases.map(({ id, runs }) => [id, runs.length])])).toEqual([[['made-up-1'], TESTS.toSorted().map((id) => [id, 1])]])
    expect(said('studio_tests_ended').map(({ runs }) => runs)).toEqual([4, 2])
  }, 90_000)

  test('bring what judges could look at, only when Studio asks for it and the settings let Studio see what a draft does (EVA-5)', async () => {
    const judgedIn = async (id: string) => ((await answerOf(id)) as { result: { judged?: StudioLinkJudgedRuns } }).result.judged
    expect(await judgedIn(order({ times: 1, judged: true }))).toBeUndefined()
    await program.stop()
    await start(settings((text) => text.replace('orders: [releases, tests]', 'orders: [releases, try, tests]')))
    await until('it is connected again', () => studio.asked.at(-1)!.takes.includes('try'))
    try {
      const locked = { id: 'secret-case', title: 'Nobody reads it', workflow: 'refund', input: {}, expect: { result: 'failed' } }
      const judged = await judgedIn(order({ times: 2, judged: true, locked: [locked] }))
      expect(judged!.leftOut).toBe(0)
      expect(judged!.runs.map(({ test }) => test).sort()).toEqual(TESTS.toSorted())
      const { title, run } = judged!.runs.find(({ test }) => test === 'small-refund')!
      expect(title).not.toBe('')
      expect(run.answer).toEqual(run.output)
      expect(run.work.calls!.length).toBeGreaterThan(0)
      expect(await judgedIn(order({ times: 1 }))).toBeUndefined()
    } finally {
      await program.stop()
      await start()
      await until('it is as before', () => !studio.asked.at(-1)!.takes.includes('try'))
    }
  }, 90_000)

  test('of a package that reads a SharePoint have its documents in themselves: the one of the area is not asked, and its settings stay as they are', async () => {
    const page = (more: string) => `  handbook:\n    - { title: Rules for refunds, text: Up to 500 euros nobody has to agree., ${more} }\n`
    const read = (account: string, pages: number) => `person: { account: ${account} }\nexpect:\n  systems:\n    - { read: find-rules, with: { question: refunds euros }, expect: "len(\${output}) == ${pages}" }\n`
    const change = (of: Parameters<typeof read>, more: string) => (all: Files) => {
      const [file, connections] = ['tests/small-refund.yaml', 'connections.yaml']
      all.set(connections, `${all.get(connections)!}  handbook: { kind: sharepoint, title: Handbook, access: person }\n`)
      all.set('policies/people.cedar', 'permit (principal is Person, action, resource);\n')
      all.set('ontology/reads/find-rules.yaml', `id: find-rules
title: Search the handbook
connection: handbook
call: { search: "\${input.question}", limit: 5 }
input: { type: object, properties: { question: { type: string, maxLength: 100 } }, required: [question] }
output: { type: array, maxItems: 5, items: { type: object, properties: { title: { type: string }, text: { type: string } }, required: [title, text] } }
state: approved
source: { kind: document, ref: handbook }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`)
      all.set(file, all.get(file)!.replace('start:\n', `start:\n${page(more)}`).replace('expect:\n  result: booked\n  systems:\n', read(...of).replace('expect:\n', 'expect:\n  result: booked\n')))
    }
    const report = async (...of: Parameters<typeof change>) => reportOf(order({}, packed(files(change(...of)))))
    expect((await report(['mia.member', 1], 'seen_by: [mia.member]')).result).toBe('passed')
    // the same page, and somebody who may not see it
    const other = await report(['victor.viewer', 1], 'seen_by: [mia.member]')
    expect(other.parts[0]!.cases.map(({ id, runs }) => [id, runs[0]!.result])).toEqual([['large-refund', 'passed'], ['small-refund', 'failed']])
  }, 90_000)

  test('that failed are a report too, and so are those that a model that is away does not let run', async () => {
    // it books without looking what the invoice says, so the test finds another amount
    model.script = (asked) => {
      const said = readsLetters(asked)
      return 'says' in said ? { says: { ...said.says, amount: '1.00' } } : said
    }
    const failed = await reportOf(order())
    expect(failed.parts[0]!.cases[0]!.runs[0]!.problem).toBeUndefined()
    expect(failed.result).toBe('failed')
    expect(failed.parts[0]!.cases.map(({ runs }) => runs.map(({ result }) => result))).toEqual([['failed', 'failed', 'failed'], ['failed', 'failed', 'failed']])
    model.refuses = 401
    const away = await reportOf(order())
    expect(away.result).toBe('failed')
    expect(away.parts[0]!.cases[0]!.runs[0]).toMatchObject({ result: 'could_not_run', problem: { code: 'model_away' } })
  }, 90_000)

  test('of two orders run one after the other', async () => {
    let atWork = 0
    let most = 0
    model.script = (asked) => {
      most = Math.max(most, atWork)
      return readsLetters(asked)
    }
    const look = setInterval(async () => (atWork = (await databases()).length), 100)
    // which of two packages comes first over the network is chance: the second is ordered while the first is at work
    const first = order()
    await until('the first is at work', () => atWork === 1)
    const second = order()
    await until('both are taken', () => said('studio_order_taken').length === 2)
    await Promise.all([reportOf(first), reportOf(second)])
    clearInterval(look)
    expect(most).toBe(1)
    expect(said('studio_tests_ended').map((line) => line.order)).toEqual([first, second])
  }, 90_000)

  test('work with the models that the area has now: an administrator has saved them on a page, with a key that stands in no file and no variable', async () => {
    const KEY = 'MARKER-saved-key'
    const asked: Array<string | null> = []
    const vendor = Bun.serve({
      port: 0, hostname: '127.0.0.1',
      async fetch(request) {
        asked.push(request.headers.get('authorization'))
        if (asked.at(-1) !== `Bearer ${KEY}`) return new Response('no', { status: 401 })
        return fetch(`${model.url}${new URL(request.url).pathname.replace('/own', '')}`, { method: request.method, headers: { 'content-type': 'application/json' }, body: await request.text() })
      },
    })
    try {
      const ada = await addPerson(program, 'Ada', { saved: ['administrator'] })
      const put = (path: string, body: object) => call(program, ada, 'PUT', `/api/v1/areas/saved/${path}`, { replaces: null, reason: 'Our own model', ...body })
      expect(await put('models/connections/own', { value: { kind: 'openai-compatible', address: `http://127.0.0.1:${vendor.port}/own`, key: 'stored' }, keys: { key: KEY } })).toMatchObject({ body: { state: 'changed', key: 'kept' } })
      expect((await put('settings/models.main', { value: { connection: 'own', model: 'saved-1', prices: { input: '1.00', output: '2.00' } } })).status).toBe(200)
      const id = order({ area: 'saved', times: 1 })
      expect(await reportOf(id)).toMatchObject({ result: 'passed', parts: [{ models: { main: { name: 'saved-1' } } }] })
      expect(asked.length).toBeGreaterThan(1)
      expect(new Set(asked)).toEqual(new Set([`Bearer ${KEY}`]))
      expect(JSON.stringify([t.lines, studio.answers.get(id)])).not.toContain(KEY)
      // somebody has taken the key away: the report says what is missing
      expect((await put('models/connections/own', { value: { kind: 'openai-compatible', address: `http://127.0.0.1:${vendor.port}/own`, key: 'none' }, keys: null, replaces: 1 })).status).toBe(200)
      expect((await put('models/connections/own', { value: { kind: 'openai-compatible', address: `http://127.0.0.1:${vendor.port}/own`, key: 'stored' }, keys: null, replaces: 3 })).body).toMatchObject({ key: 'missing' })
      asked.length = 0
      const report = await reportOf(order({ area: 'saved', times: 1 }))
      expect([report.result, asked]).toEqual(['failed', []])
      expect(JSON.stringify(report)).toContain('Nobody has given the Runtime the key for it yet')
    } finally {
      await vendor.stop(true)
    }
  }, 90_000)

  test('run by hand too, as the documentation says, also where the command gets no input', async () => {
    const [own, draft] = [settings(), join(t.folder, 'draft.tar.gz')]
    writeFileSync(draft, packed())
    const child = Bun.spawn([process.execPath, join(import.meta.dir, '../main.ts'), 'test', '--settings', own.file!, '--area', 'try-out', '--package', draft, '--release'], { env: { ...process.env, ...env() }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    const lines = out.trim().split('\n').map((line) => JSON.parse(line))
    expect([code, lines.length, lines.at(-1).end.report.result]).toEqual([0, 7, 'passed'])
  }, 60_000)
})

describe('there is no report, and the person in Studio reads why', () => {
  test('the area is not one for tests', async () => {
    expect(await why(order({ area: 'finance' }))).toEqual(['area_not_for_tests', expect.stringContaining('is for real work')])
  }, 60_000)

  test('a connection of the settings file has its secret from an administrator: without it nothing runs, and with it the tests go through', async () => {
    const all = async () => (await reportOf(order({ area: 'stored', times: 1 }))).parts[0]!.cases.flatMap(({ runs }) => runs.map(({ result, problem }) => [result, problem?.message]))
    expect(await all()).toEqual(Array(2).fill(['could_not_run', 'Nobody has given the secret of the connection "ledgerly" yet. An administrator of the area does it on the page of the connection.']))
    const ada = await addPerson(program, 'Ada', { stored: ['administrator'] })
    expect((await call(program, ada, 'PUT', '/api/v1/areas/stored/connections/ledgerly/secret', { value: DEV_LEDGERLY.apiKeys.clerk })).status).toBe(200)
    expect(await all()).toEqual(Array(2).fill(['passed', undefined]))
    expect(JSON.stringify(t.lines)).not.toContain(DEV_LEDGERLY.apiKeys.clerk)
  }, 90_000)

  test('a connection that is not marked for tests is not reached: no run of the tests passes', async () => {
    const report = await reportOf(order({ area: 'real-system' }))
    expect(report.result).toBe('failed')
    expect(report.parts[0]!.cases.flatMap(({ runs }) => runs.map(({ result }) => result))).toEqual(Array(6).fill('could_not_run'))
  }, 60_000)

  test('some of the tests alone, a locked case with the name of an open one, a release that is gone, and a draft that nobody can read', async () => {
    expect(await why(order({ tests: ['small-refund'] }))).toEqual(['not_supported', 'This Runtime runs all tests of a draft, and not some of them alone.'])
    expect(await why(order({ locked: [parse(files().get('tests/small-refund.yaml')!) as Record<string, unknown>] }))).toEqual(['could_not_run', 'A locked case has the name of a test of the package, "small-refund". Give one of them another name.'])
    expect(await why(order({ before: { version: '0.8.0', digest: 'a'.repeat(64), file: { digest: 'b'.repeat(64), bytes: 10 } } }))).toEqual(['could_not_run', 'Studio has no file of release 0.8.0 any more, which the tests compare with. Start them again.'])
    const [code, message] = (await why(order({}, new Uint8Array([1, 2, 3])))) as [string, string]
    expect(code).toBe('could_not_run')
    expect(message).not.toMatch(/undefined|\/tmp/)
  }, 60_000)

  test('the program has no temporary folder, as in a container whose file system is only read', async () => {
    const { TMPDIR: own } = process.env
    process.env.TMPDIR = join(own!, 'not-there')
    try {
      const [code, message] = (await why(order())) as [string, string]
      expect(code).toBe('could_not_run')
      expect(message).toContain('--tmpfs /tmp')
    } finally {
      process.env.TMPDIR = own
    }
    expect((await reportOf(order())).result).toBe('passed')
  }, 60_000)

  test('the server has no room for the connections of the tests: the report says so, and not that the cases are wrong', async () => {
    const login = new URL(t.env.TESTS_URL!).username
    const [{ open }] = (await postgres`select count(*)::int as open from pg_stat_activity where usename = ${login}`) as [{ open: number }]
    await postgres.unsafe(`alter role "${login}" connection limit ${open + 2}`)
    try {
      const { result, parts } = await reportOf(order())
      const problems = parts[0]!.cases.flatMap(({ runs }) => runs.flatMap(({ problem }) => problem ?? []))
      expect([result, problems.length > 0]).toEqual(['failed', true])
      // the words in brackets say what wanted one: the test itself, or something that it was doing just then, such as reading the secrets
      expect(new Set(problems.map(({ message }) => message?.replace(/ \([\w. ]+\)/, '')))).toEqual(new Set(['The database server takes no more connections. This says nothing about the case. Run the tests again.']))
    } finally {
      await postgres.unsafe(`alter role "${login}" connection limit -1`)
    }
  }, 60_000)

  test('the login may not make a database', async () => {
    const login = `nexgile_test_agents_${crypto.randomUUID().slice(0, 8)}`
    await postgres.unsafe(`create role ${login} login password 'made-up-password'`)
    const mayNot = Object.assign(new URL(t.env.TESTS_OWNER_URL!), { username: login, password: 'made-up-password' }).href
    await program.stop()
    const own = { ...env(), TESTS_OWNER_URL: mayNot }
    program = await t.start({ env: own }, settings())
    try {
      expect(await why(order())).toEqual(['could_not_run', 'The login of "studio.testDatabase.ownerUrl" may not make a database. As an administrator of that server: alter role <login> createdb.'])
    } finally {
      await program.stop()
      await postgres.unsafe(`drop role ${login}`)
      await start()
    }
  }, 60_000)
})

describe('meanwhile', () => {
  /** The model says nothing until it is let go, so the tests stand still. */
  function hold(): () => void {
    const { script } = model
    let isHeld = true
    model.script = (asked) => (isHeld ? { tool: 'list-invoices', input: { customerId: (asked.input as { customerId: string }).customerId } } : script(asked))
    return () => {
      isHeld = false
      model.script = script
    }
  }
  const atWork = () => until('the tests are at work', () => model.calls > 0, 30_000)

  test('somebody stops them: the program for the tests ends, nothing is answered, and the next ones run', async () => {
    const letGo = hold()
    const id = order()
    await atWork()
    expect(await databases()).toHaveLength(1)
    studio.stopOrder(id)
    await until('its database is gone', async () => (await databases()).length === 0, 30_000)
    letGo()
    expect((await reportOf(order())).result).toBe('passed')
    expect(studio.answers.has(id)).toBe(false)
  }, 90_000)

  test('the program ends: it does not wait for them, and the next one begins them again', async () => {
    const letGo = hold()
    const id = order()
    await atWork()
    const began = performance.now()
    await program.stop()
    expect(performance.now() - began).toBeLessThan(30_000)
    expect([await databases(), studio.answers.has(id)]).toEqual([[], false])
    letGo()
    studio.endLeases()
    await start()
    expect((await reportOf(id)).result).toBe('passed')
    expect(studio.answers.get(id)).toHaveLength(1)
  }, 90_000)

  test('a database and files that a killed program left behind are deleted by the next run, and what is new or of somebody else is not', async () => {
    const day = 24 * 60 * 60_000
    const left = [['nexgile-order-old', day + 60_000], ['nexgile-tests-old', day + 60_000], ['nexgile-order-new', day - 60_000], ['other-old', 2 * day]] as const
    for (const [name, age] of left) {
      mkdirSync(join(tmpdir(), name))
      writeFileSync(join(tmpdir(), name, 'locked.json'), '[]')
      utimesSync(join(tmpdir(), name), new Date(Date.now() - age), new Date(Date.now() - age))
    }
    const seconds = Math.floor(Date.now() / 1000)
    const [old, fresh, other] = [`nexgile_tests_${seconds - 4000}_0123abcd`, `nexgile_tests_${seconds - 60}_0123abcd`, 'nexgile_tests_of_somebody']
    for (const name of [old, fresh, other]) await postgres.unsafe(`create database "${name}"`)
    try {
      await reportOf(order())
      expect((await databases()).toSorted()).toEqual([fresh, other].toSorted())
      expect(left.map(([name]) => name).filter((name) => readdirSync(tmpdir()).includes(name))).toEqual(['nexgile-order-new', 'other-old'])
    } finally {
      for (const [name] of left) rmSync(join(tmpdir(), name), { recursive: true, force: true })
      for (const name of [old, fresh, other]) await postgres.unsafe(`drop database if exists "${name}"`)
    }
  }, 60_000)
})
