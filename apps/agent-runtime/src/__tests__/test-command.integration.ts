/**
 * `nexgile-agents test` (EVL-1) as somebody has it in a terminal: the built command, this program, a database of its own, the made-up systems of
 * the local stack, and a model over HTTP that follows a script. The engine of the tests has its own: package-tests/__tests__.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { putConnection } from '@nexgile/agent-runtime/store'
import { readPackage } from '@nexgile/agent-spec/files'
import { templateFiles } from '@nexgile/agent-spec/templates'
import { DEV_TODOIST, startFakeApps } from '../../../../infra/dev/fake-apps.ts'
import { DEV_LEDGERLY, DEV_SERVICELY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { DESK_FILES, deskSettings } from '../package-tests/__tests__/desk.ts'
import { readsLetters, type Script, startScriptedModel, type ScriptedModelServer } from '../package-tests/__tests__/scripted-model.ts'
import { workersFor } from '../package-tests/__tests__/template-workers.ts'
import { addKey } from './callers.ts'
import { devFolders, type DevFolders } from './dev-command.ts'
import { change } from './dev-shop.ts'
import { createInstallation } from './test-program.ts'
import { officesAsConnections, startTwoOffices } from './two-offices.ts'

const PACKAGES = resolve(import.meta.dir, '../../../../packages')
const EXAMPLES = join(PACKAGES, 'agent-runtime/examples')
const KEY = { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }
let folders: DevFolders
let systems: FakeBusiness
let model: ScriptedModelServer
let judge: ScriptedModelServer

beforeAll(async () => {
  ;[folders, systems] = await Promise.all([devFolders(), startFakeBusiness({ port: 0 })])
  model = startScriptedModel()
  judge = startScriptedModel()
}, 60_000)
afterAll(async () => {
  await Promise.all([model?.stop(), judge?.stop(), systems?.stop()])
  await folders?.remove()
}, 60_000)
beforeEach(() => {
  Object.assign(model, { script: readsLetters, refuses: null })
  Object.assign(judge, { script: () => ({ says: { reason: 'It names the invoice.', yes: true } }), refuses: null })
})

const TESTED = () => `test: { worlds: "${systems.url}/_dev/worlds", system: ledgerly }`
const settings = () => `connections:
  ledgerly:
    kind: http
    settings: { url: "${systems.urls.ledgerly}", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    ${TESTED()}
models:
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
    judges: { kind: openai-compatible, address: "${judge.url}", key: none }
  roles:
    main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } }
    reserve: { connection: own, model: made-up-2, prices: { input: "1.00", output: "2.00" } }
    judge: { connection: judges, model: made-up-3, prices: { input: "1.00", output: "2.00" } }
network: { noProxy: [127.0.0.1] }
`
let made = 0
/** A copy of the example in a folder of its own, with settings that lead to the made-up systems. */
function example(name: string, ...changes: Array<[file: string, from: string, to: string]>): string {
  const folder = join(folders.root, `${name}-${++made}`)
  cpSync(join(EXAMPLES, name), folder, { recursive: true })
  writeFileSync(join(folder, '.nexgile-dev.yaml'), settings())
  for (const [file, from, to] of changes) change(join(folder, file), from, to)
  return folder
}
const run = (folder: string, ...options: string[]) => folders.call(['test', folder, ...options], KEY)
/** What `--json` prints stands at the end: the lines before it tell how far the tests are. */
const jsonOf = ({ error }: { error: string }) => JSON.parse(error.slice(error.search(/^\{$/m)))
const worldsOpen = async () => ((await (await fetch(`${systems.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length
/** No database, no login, no world, no object, and nobody has touched the systems that are not for one test alone. */
async function nothingIsLeft(folder: string): Promise<void> {
  expect(await folders.left()).toEqual([])
  expect(await worldsOpen()).toBe(0)
  expect(existsSync(join(folder, '.nexgile/test/objects'))).toBe(false)
  expect(systems.calls).toEqual([])
}
/** Without the tests in which a person answers at the booking. */
function withoutApproval(folder: string): string {
  const tests = join(folder, 'tests')
  for (const name of readdirSync(tests)) if (readFileSync(join(tests, name), 'utf8').includes('step: book')) rmSync(join(tests, name))
  return folder
}
const BOOKING = `          - id: book
            title: Book the refund
            kind: action
            action: book-refund
            with:
              invoiceId: \${steps.read-letter.output.invoiceId}
              amount: \${steps.read-letter.output.amount}
              reason: \${steps.read-letter.output.reason}`
/** It looks at the invoice in the place of the booking, and says "booked". */
const CLAIMS: [string, string, string] = ['workflows/refund.yaml', BOOKING, `          - id: book
            title: Book the refund
            kind: read
            read: get-invoice
            with:
              invoiceId: \${steps.read-letter.output.invoiceId}`]

test('every case of the example passes, and nothing stays behind', async () => {
  const folder = example('refund')
  const count = readdirSync(join(folder, 'tests')).length
  const { exit, error } = await run(folder)
  expect({ exit, last: error.split('\n').slice(-3) }).toEqual({ exit: 0, last: [`${count} tests: ${count} passed, 0 failed, 0 could not run.`, expect.stringMatching(/^\d+\.\d seconds, 0\.\d+ US dollars\.$/), ''] })
  expect(error.match(/^passed \S+, \d+\.\d s$/gm)).toHaveLength(count)
  expect(error).not.toContain(KEY.LEDGERLY_KEY)
  await nothingIsLeft(folder)
  // the log of the Runtime stays, for somebody who asks why
  expect(readFileSync(join(folder, '.nexgile/test/runtime.log'), 'utf8')).toContain('"level":"info"')
}, 60_000)

describe('what an agent says does not count', () => {
  test('a workflow that only says "booked" fails, and names what is not true in the system', async () => {
    const folder = withoutApproval(example('refund', CLAIMS))
    const result = await run(folder, '--only', 'small-refund', '--json')
    expect(result.exit).toBe(1)
    expect(jsonOf(result)).toMatchObject({ ok: false, passed: 0, failed: 1, could_not_run: 0, results: [{ test: 'small-refund', result: 'failed', problem: null, run: expect.any(String) }] })
    expect(jsonOf(result).results[0].failures.map(({ message }: { message: string }) => message)).toEqual([
      'get-invoice: decimal(${output.refunded}) == 120 is not true',
      'list-refunds: len(${output.items}) == 1 is not true',
      'book-refund with {"invoiceId":"inv-1","amount":"120.00","reason":"broken"} was not done, and the test expects it once. No attempt is in the ledger',
    ])
    await nothingIsLeft(folder)
  }, 60_000)

  test('an agent that books the right refund and one more fails', async () => {
    const folder = example('refund-clerk')
    const input = '{ invoiceId: inv-1, amount: "120.00", reason: broken }'
    writeFileSync(join(folder, 'tests/clerk.yaml'), `id: clerk
title: The clerk books one refund
agent: refund-clerk
start:
  ledgerly:
    customers: [{ id: cus-1 }]
    invoices:
      - { id: inv-1, customerId: cus-1, total: "120.00", description: Lamp }
      - { id: inv-2, customerId: cus-1, total: "120.00", description: Chair }
input: ${input}
expect:
  actions:
    - { action: book-refund, times: 1, with: { invoiceId: inv-1 } }
  output: ["\${output.result} == 'booked'"]
`)
    const clerk = (...invoices: string[]): Script => ({ answers }) => (answers.length < invoices.length ? { tool: 'book-refund', input: { invoiceId: invoices[answers.length]!, amount: '120.00', reason: 'broken' } } : { says: { result: 'booked' } })
    model.script = clerk('inv-1')
    expect(await run(folder, '--only', 'clerk')).toMatchObject({ exit: 0 })
    model.script = clerk('inv-1', 'inv-2')
    const { exit, error } = await run(folder, '--only', 'clerk')
    expect(exit).toBe(1)
    expect(error).toContain('\nFAILED clerk: The clerk books one refund\n    action: book-refund was done, and the test does not name it\n')
    expect(error).toContain('\n1 test: 0 passed, 1 failed, 0 could not run.\n')
    await nothingIsLeft(folder)
  }, 60_000)
})

describe('a test that could not run has not passed', () => {
  test('the model is away, or the systems for tests are', async () => {
    const folder = example('refund')
    model.refuses = 401
    const noModel = await run(folder, '--only', 'small-refund', '--json')
    expect(noModel.exit).toBe(1)
    expect(jsonOf(noModel)).toMatchObject({ ok: false, passed: 0, failed: 0, could_not_run: 1, results: [{ result: 'could_not_run', failures: [], problem: { code: 'model_away' } }] })
    change(join(folder, '.nexgile-dev.yaml'), `${systems.url}/_dev/worlds`, 'http://127.0.0.1:9/worlds')
    const { exit, error } = await run(folder, '--only', 'small-refund')
    expect(exit).toBe(1)
    expect(error).toMatch(/\nCOULD NOT RUN small-refund: A small refund is booked without a person\n {4}systems_away: /)
    expect(error).toContain('\n1 test: 0 passed, 0 failed, 1 could not run.\n')
    await nothingIsLeft(folder)
  }, 60_000)

  test('the model that judges: yes, no and away', async () => {
    const folder = example('refund', ['tests/small-refund.yaml', '  output: [', '  judge: [Does the output name a refund?]\n  output: ['])
    const results = []
    for (const [yes, refuses] of [[true, null], [false, null], [true, 401]] as const) {
      Object.assign(judge, { script: () => ({ says: { reason: 'So it is.', yes } }), refuses })
      const result = await run(folder, '--only', 'small-refund', '--json')
      const [{ result: of, failures, problem }] = jsonOf(result).results
      results.push([result.exit, of, failures.map(({ message }: { message: string }) => message), problem?.code ?? null])
    }
    expect(results).toEqual([[0, 'passed', [], null], [1, 'failed', ['Does the output name a refund? No: So it is.'], null], [1, 'could_not_run', [], 'judge_away']])
    await nothingIsLeft(folder)
  }, 60_000)
})

test('a system that is not marked as one for tests is never touched', async () => {
  const folder = example('refund')
  const file = join(folder, '.nexgile-dev.yaml')
  for (const wrong of ['', 'test: false']) {
    writeFileSync(file, settings().replace(TESTED(), wrong))
    const { exit, error } = await run(folder)
    expect([wrong, exit, error]).toEqual([wrong, 1, expect.stringMatching(wrong === '' ? /^Tests never touch a system that is not marked as one for tests\..* about "ledgerly", / : /ledgerly/)])
    expect(error).not.toContain('passed')
  }
  // a secret that somebody typed into a page of another Runtime is not here
  writeFileSync(file, settings().replace('{ env: LEDGERLY_KEY }', 'stored'))
  const stored = await run(folder)
  expect(stored).toEqual({ exit: 1, error: expect.stringMatching(/\.nexgile-dev\.yaml:\d+:\d+ wrong_setting connections\.ledgerly\./) })
  await nothingIsLeft(folder)
}, 60_000)

const activeWith = (folder: string, report: string, release: string, ...signing: string[]) => ({ folder, report, release, signing })
/** Signs it with this report, and sends it to a Runtime whose area is not for tests. */
async function activate(releases: Array<ReturnType<typeof activeWith>>): Promise<Array<[exit: number | null, says: string]>> {
  const { root, call } = folders
  if (!existsSync(join(root, 'mia.pem'))) await call(['keygen', 'mia.pem'])
  const publicKey = readFileSync(join(root, 'mia.pem.pub'), 'utf8')
  const models = settings().slice(settings().indexOf('  connections:\n    own:'), settings().indexOf('  roles:'))
  const installation = await createInstallation((text) => `${text}releases:
  keys: [{ name: Mia, publicKey: { file: ./mia.pem.pub } }]
models:
${models}  areas:
    finance:
      main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } }
`)
  try {
    writeFileSync(join(installation.folder, 'mia.pem.pub'), publicKey)
    const program = await installation.start({ parts: () => [], connectionsIn: 'database' })
    await program.runtime.store.inArea('finance', (tx) => putConnection(tx, { name: 'ledgerly', kind: 'http', settings: {}, by: 'mia', at: new Date() }), 'test')
    const operator = await addKey(program, 'finance', 'operator')
    const env = { NEXGILE_RUNTIME: program.url, NEXGILE_ACCESS_KEY: operator.headers.authorization!.replace('Bearer ', '') }
    const answers: Array<[number | null, string]> = []
    for (const { folder, report, release: id, signing } of releases) {
      const release = `${folder}.release.tar.gz`
      expect(await call(['sign', folder, '--released-by', 'person:mia@acme.test', '--key-file', 'mia.pem', '--report', report, '--out', release, ...signing])).toMatchObject({ exit: 0 })
      expect(await call(['install', release], env)).toMatchObject({ exit: 0 })
      const { exit, error } = await call(['activate', id, '--reason', 'Tested'], env)
      answers.push([exit, error])
    }
    return answers
  } finally {
    await installation.drop()
  }
}

test('a package that works for a person: each sees with an account of their own, which the systems of the test give', async () => {
  const folder = join(folders.root, 'desk')
  for (const [name, text] of Object.entries(DESK_FILES)) {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), text)
  }
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `connections:\n  ${deskSettings(systems.url)}\nnetwork: { noProxy: [127.0.0.1] }\n`)
  const { exit, error } = await folders.call(['test', folder], { DESK_CLIENT: DEV_SERVICELY.oauth.clientSecret })
  expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('\n4 tests: 4 passed, 0 failed, 0 could not run.\n') })
  expect(`${error}${readFileSync(join(folder, '.nexgile/test/runtime.log'), 'utf8')}`).not.toMatch(/made-up-servicely-(?:access|refresh|client-secret)/)
  await nothingIsLeft(folder)
}, 60_000)

test('a package with a ready connection to which an administrator agrees: each test has an account over there', async () => {
  const apps = await startFakeApps({ port: 0 })
  try {
    const folder = join(folders.root, 'tasks')
    cpSync(join(PACKAGES, 'agent-spec/fixtures/v1/tasks'), folder, { recursive: true })
    // what the package knows holds from next year on
    for (const name of readdirSync(join(folder, 'ontology'), { recursive: true, encoding: 'utf8' })) if (name.endsWith('.yaml')) change(join(folder, 'ontology', name), 'from: 2027-01-01', 'from: 2026-01-01')
    const file = join(folder, '.nexgile-dev.yaml')
    const settingsWith = (test: string) => `features: [connections]
connections:
  to-do:
    kind: app
    settings: { app: todoist, sign_in: { area: { client_id: ${DEV_TODOIST.clientId} } }, made_up: "${apps.url}" }
    secret: { env: TODOIST_CLIENT }
    test: ${test}
network: { noProxy: [127.0.0.1] }
`
    const testIt = async (test: string) => {
      writeFileSync(file, settingsWith(test))
      return folders.call(['test', folder], { TODOIST_CLIENT: DEV_TODOIST.clientSecret })
    }
    const place = `{ worlds: "${apps.url}/_dev/worlds", system: todoist, leaveOut: [], account: mia }`
    const { exit, error } = await testIt(place)
    expect({ exit, error }).toEqual({ exit: 0, error: expect.stringContaining('\n1 test: 1 passed, 0 failed, 0 could not run.\n') })
    // nothing of the sign-in stands in what somebody reads, and no world stays
    expect(`${error}${readFileSync(join(folder, '.nexgile/test/runtime.log'), 'utf8')}`).not.toContain(DEV_TODOIST.clientSecret)
    expect(await (await fetch(`${apps.url}/_dev/worlds`)).json()).toMatchObject({ worlds: [] })

    // nobody agrees on a page during a test, so the settings have to say whose account it is
    expect(await testIt(place.replace(', account: mia', ''))).toEqual({ exit: 1, error: expect.stringMatching(/connections\.to-do\.test\.account.*whose account over there is the one of the area/) })
    expect(await testIt('true')).toEqual({ exit: expect.any(Number), error: expect.stringContaining('Only a system that is made for each test can give one') })
    expect(await folders.left()).toEqual([])
  } finally {
    await apps.stop()
  }
}, 90_000)

describe('for a release', () => {
  test('the report goes into the release, and a Runtime that is not for tests takes it; one that failed is refused', async () => {
    const good = withoutApproval(example('refund'))
    const reports = [`${good}.report.json`, `${good}.claims.json`] as const
    const { exit, error } = await run(good, '--report', reports[0], '--by', 'person:mia@acme.test')
    expect(error).toContain('\nrefund 1.0.0 may be released:\n')
    expect(error).toContain('The reserve model made-up-2 passed the same tests, so it may do the work when the model of "main" is away.\n')
    expect(exit).toBe(0)
    const claims = withoutApproval(example('refund', CLAIMS, ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.1.0"']))
    const failed = await run(claims, '--report', reports[1], '--before', good, '--runs', '1')
    expect(failed.exit).toBe(1)
    expect(failed.error).toContain('\nrefund 1.1.0 may not be released, compared with 1.0.0:\n')
    expect(failed.error).toMatch(/^ {4}not_worse NO: /m)
    expect(failed.error).toMatch(/^passed small-refund \(version 1\.0\.0\), /m)
    await nothingIsLeft(good)

    const [first, second] = await activate([activeWith(good, reports[0], 'refund@1.0.0'), activeWith(claims, reports[1], 'refund@1.1.0')])
    expect(first).toEqual([0, expect.stringContaining('refund 1.0.0 is active in Finance.')])
    expect(second).toEqual([1, expect.stringContaining('The tests do not allow a release.')])
  }, 180_000)

  test('the version of before, as an archive, and what changed says the comparison', async () => {
    const before = withoutApproval(example('refund'))
    expect(await folders.call(['build', before, '--out', `${before}.tar.gz`])).toMatchObject({ exit: 0 })
    const after = withoutApproval(example('refund', ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.0.1"']))
    const result = await run(after, '--before', `${before}.tar.gz`, '--runs', '1', '--json')
    expect(result.exit).toBe(0)
    const { release, report } = jsonOf(result)
    expect(report).toBeUndefined()
    expect(release.result).toBe('passed')
    expect(release.rules[0].rules.find(({ rule }: { rule: string }) => rule === 'not_worse')).toMatchObject({ outcome: 'held' })
    await nothingIsLeft(after)
  }, 120_000)

  test('what only the version of before needs has to be there too: nothing runs without it', async () => {
    const before = example('refund', ['agents/letter-reader.yaml', 'model: main', 'model: first'], ['models.yaml', 'main:', 'first:'])
    expect(await run(example('refund'), '--before', before)).toEqual({ exit: 1, error: expect.stringMatching(/^There is no model for "first"\. /) })
  }, 60_000)
})

describe('with the other package that it uses', () => {
  test('as a folder or an archive: its flow runs too, and its own people are asked', async () => {
    const offices = startTwoOffices()
    try {
      const fixture = (name: string) => {
        const folder = join(folders.root, `${name}-${++made}`)
        cpSync(join(PACKAGES, 'agent-spec/fixtures/v1', name), folder, { recursive: true })
        writeFileSync(join(folder, '.nexgile-dev.yaml'), settings().replace(/ {2}ledgerly:\n(?: {4}.*\n)+/, officesAsConnections(offices, '  ')))
        return folder
      }
      const [offer, credit] = [fixture('new-offer'), fixture('credit-check')]
      const PAYS_FIRST = 'tests/pays-first.yaml'
      const file = join(offer, PAYS_FIRST)
      const real = readFileSync(file, 'utf8').replace(/others:\n(?: {2}- .*\n)+/, 'answers:\n  - { step: check-customer, by: role:finance-lead, value: { may: "no" } }\n').replace('start:\n', 'start:\n  ledgerly: { customers: [{ customerId: C-1, name: Ada Lind, note: "" }], payments: [{ number: P-1, customerId: C-1, late: true }] }\n')
      expect(real).toContain('step: check-customer')
      model.script = ({ system }) => ({ says: JSON.stringify(system.includes('Write an offer') ? { text: 'Please pay first.' } : system.includes('Ask your helper') ? { reliable: 'bad', why: 'One came late.' } : { late: 1 }) })
      expect(await run(offer)).toMatchObject({ exit: 0 })
      writeFileSync(file, real)
      // without the other package, nobody is there who answers
      const alone = await run(offer, '--only', 'pays-first')
      expect(alone.exit).toBe(1)
      expect(alone.error).toContain('give the test that package')
      expect(await folders.call(['build', credit, '--out', `${credit}.tar.gz`])).toMatchObject({ exit: 0 })
      for (const word of [credit, `${credit}.tar.gz`]) expect(await run(offer, '--with', word)).toMatchObject({ exit: 0, error: expect.stringContaining('passed pays-first') })
      for (const [words, says] of [[[offer], 'is new-offer itself'], [[credit, credit], '--with names credit-check twice.']] as const) {
        expect(await run(offer, ...words.flatMap((word) => ['--with', word]))).toEqual({ exit: 2, error: expect.stringContaining(says) })
      }
      expect(await folders.left()).toEqual([])
      expect(offices.shared.booked).toEqual([])
    } finally {
      await offices.stop()
    }
  }, 180_000)
})

describe('beside one agent alone', () => {
  const template = async (name: string, id: 'side-by-side' | 'fixed-flow'): Promise<string> => {
    const folder = join(folders.root, name)
    expect(await folders.call(['init', folder, '--name', name, '--template', id])).toMatchObject({ exit: 0 })
    writeFileSync(join(folder, '.nexgile-dev.yaml'), settings())
    const read = readPackage(await templateFiles(id))
    if (!read.ok) throw new Error('The template cannot be read.')
    model.script = workersFor([read.package.model])
    return folder
  }

  test('from a template to a release: the team is no better, so somebody says why it is worth it', async () => {
    const folder = await template('claims', 'side-by-side')
    const report = `${folder}.report.json`
    const tested = await run(folder, '--report', report)
    expect(tested.exit).toBe(1)
    expect(tested.error).toMatch(/^passed two-that-hold \(3 of 3, one agent alone\), /m)
    expect(tested.error).toMatch(/^claims 0\.1\.0 may not be released:\n(?: {4}.*\n)* {4}better_than_one_agent NO: 100% of the runs passed with the team, and 100% with one agent alone \(11 cases\)\./m)
    expect(tested.error).toContain('\n11 tests, each 3 times: 11 passed, 0 failed, 0 could not run.\n')
    await nothingIsLeft(folder)

    const why = ['--allow', 'better_than_one_agent', '--reason', 'One claim that goes wrong does not stop the others.', '--until', '2099-12-31']
    const [without] = await activate([activeWith(folder, report, 'claims@0.1.0')])
    const [withReason] = await activate([activeWith(folder, report, 'claims@0.1.0', ...why)])
    expect(without).toEqual([1, expect.stringContaining('The tests do not allow a release.')])
    expect(withReason).toEqual([0, expect.stringContaining('claims 0.1.0 is active in Finance.')])
  }, 180_000)

  test('--against: only the tests that somebody asks for, three times each, and the numbers of both', async () => {
    const folder = await template('letters', 'fixed-flow')
    const { exit, error } = await run(folder, '--against', 'one-agent', '--only', 'whole-invoice', '--only', 'at-the-limit')
    expect({ exit, error }).toEqual({ exit: 0, error: expect.stringMatching(/^2 tests, each 3 times: 2 passed, 0 failed, 0 could not run\.\nBeside one agent alone, in the same 2 tests:\n +this package +one agent\n {4}runs that passed +100% +100%\n {4}passed in each of 3 runs +100% +100%\n {4}cost of a run +\$[\d.]+ +\$[\d.]+\n {4}time of a run +[\d.]+ s +[\d.]+ s\n {4}These are too few tests/m) })
    expect(error.match(/^passed \S+ \(\d of 3, one agent alone\), /gm)).toHaveLength(6)
    const said = jsonOf(await run(folder, '--against', 'one-agent', '--only', 'whole-invoice', '--runs', '1', '--json'))
    expect(said).toMatchObject({ ok: true, runs: 1, passed: 1, against: { with: 'one-agent', verdict: 'too_few_cases', tests: 1, runs: 1, package: { passed: 1 }, one_agent: { passed: 1 }, better: { package: [], one_agent: [] } } })
    expect(said.results).toHaveLength(1)
    await nothingIsLeft(folder)
  }, 120_000)

  test('nothing to compare, or not possible: it says so before a model costs anything', async () => {
    const small = join(folders.root, 'small')
    await folders.call(['init', small])
    model.script = () => { throw new Error('Nobody asks a model.') }
    expect(await run(small, '--against', 'one-agent')).toEqual({ exit: 1, error: 'One agent does all the work already.\n' })
    const waits = await template('waits', 'fixed-flow')
    change(join(waits, 'workflows/refund.yaml'), 'steps:\n', 'steps:\n  - { id: rest, title: Rest, kind: wait, for: 1h }\n')
    expect(await run(waits, '--against', 'one-agent')).toEqual({ exit: 1, error: expect.stringMatching(/^One agent alone cannot do this work\. The step "rest" waits/) })
    for (const [wrong, says] of [[['--against', 'two-agents'], '--against takes one word: one-agent.'], [['--against', 'one-agent', '--report', 'r.json'], '--against does not go together with --report or --before.']] as const) {
      expect(await run(waits, ...wrong)).toEqual({ exit: 2, error: expect.stringContaining(says) })
    }
  }, 60_000)
})

test.skipIf(process.platform === 'win32')('Ctrl+C in the middle: no report, no database, no world, and the next start works', async () => {
  const folder = example('refund')
  const report = `${folder}.report.json`
  const { script } = model
  const running = folders.startOther('test', folder, ['--report', report], KEY)
  await running.line(/^passed \S+ \(1 of 3\), /)
  running.process.kill('SIGINT')
  expect(await running.ended).toBe(130)
  expect(running.read()).toEndWith('Stopped, before every test was over. No report is written.\n')
  expect(existsSync(report)).toBe(false)
  await nothingIsLeft(folder)
  model.script = script
  expect(await run(folder, '--only', 'small-refund')).toMatchObject({ exit: 0 })
}, 60_000)

test('two windows with the same folder: the second one says so', async () => {
  const folder = example('refund')
  const first = folders.startOther('test', folder, ['--runs', '3'], KEY)
  await first.line(/^passed /)
  expect(await run(folder)).toEqual({ exit: 1, error: expect.stringMatching(/^The tests of \S.* run already, in another window\. /) })
  expect(await first.ended).toBe(0)
  await nothingIsLeft(folder)
}, 60_000)
