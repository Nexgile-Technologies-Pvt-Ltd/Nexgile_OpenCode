/**
 * Tests out of real cases whose packages do more than ask a system (QUA-3): somebody gave a file, an agent remembered, a workflow kept something,
 * documents were searched, a worker answered, the run worked for a person. Each case runs, and the test out of it runs without any system.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { type RunningWorker, startWorker } from '@nexgile/adk/worker'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import { lettersFiles } from '../../__tests__/letters.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import { jsonLog } from '../../log.ts'
import type { Settings } from '../../settings.ts'
import type { ProgramBench } from '../bench.ts'
import { TestWorkers } from '../workers.ts'
import { type BenchWorld, exampleWith, startBenchWorld } from './bench-world.ts'
import { deskSettings, deskWith } from './desk.ts'
import { handbookSettings, handbookWith, readsTheHandbook } from './handbook.ts'
import { POST_FILES } from './post.ts'
import { AS_IT_WAS, madeTest, realCase } from './real-cases.ts'
import { ledgerFunctions, returnsPackage } from './returns.ts'
import { type Asked, dataIn, readsLetters, type ScriptAnswer } from './scripted-model.ts'

const meanings = processMeaningFinder()
const KEY = `nxr_${'made-up-key-of-the-worker-for-tests'.padEnd(43, '0')}`
let world: BenchWorld
let bench: ProgramBench | null = null
let door: TestWorkers | null = null
let worker: RunningWorker | null = null

beforeAll(async () => {
  world = await startBenchWorld()
  Object.assign(world.installation.env, { DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password, DESK_CLIENT: DEV_SERVICELY.oauth.clientSecret, WORKER_KEY: KEY })
}, 60_000)
afterEach(async () => {
  await worker?.stop({ withinSeconds: 0 })
  await bench?.close()
  await door?.close()
  worker = bench = door = null
}, 60_000)
afterAll(async () => void (await Promise.all([world?.stop(), meanings.close()])), 60_000)

const LEDGERLY = / {6}ledgerly:\n(?: {8}.*\n)+/
const withConnection = (text: string): Settings => world.settings((all) => all.replace(LEDGERLY, `      ${text}\n`))
const packageOf = (files: Iterable<[string, string | Uint8Array]>): AgentPackage => {
  const read = readPackage(new Map([...files].map(([path, text]) => [path, typeof text === 'string' ? new TextEncoder().encode(text) : text])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const says = ({ result, problem, failures, notes }: TestResult) => ({ result, problem, failures: failures.map(({ message }) => message), notes })
const PASSED: ReturnType<typeof says> = { result: 'passed', problem: null, failures: [], notes: [] }

/** The case runs, and the test out of it passes, also with nothing of the settings that the case had. */
async function again(pkg: AgentPackage, one: PackageTest, own: Settings = world.settings()): Promise<{ test: PackageTest; text: string; notes: string[] }> {
  bench ??= world.bench({ rooms: 30, ...(door && { workers: door }) }, own)
  const { seen, result } = await realCase(bench, pkg, one)
  expect(says(result)).toEqual(PASSED)
  const { file, notes } = await madeTest(pkg, seen, meanings, AS_IT_WAS, one.person?.roles)
  const { results } = await runTests(bench, { ...pkg, tests: { [file.test.id]: file.test } })
  if (results[0]!.result !== 'passed') console.log(file.text)
  expect(says(results[0]!)).toEqual(PASSED)
  return { test: file.test, text: file.text, notes }
}

test('a file that somebody gave has another name and another text, and is still the same kind of file', async () => {
  world.model.script = ({ asked }: Asked) => ({ says: { days: Number(/(\d+) (?:days|Tagen)/.exec(asked[0]!.slice(asked[0]!.indexOf('source="the file')))?.[1] ?? 0) } })
  const pkg = packageOf(Object.entries(POST_FILES))
  const letter = { name: 'Kündigung Haferkamp.PDF', text: 'Bitte nehmen Sie das Gerät binnen 14 Tagen zurück.\nPetra Haferkamp, Lindenallee 14, 50667 Köln' }
  const one: PackageTest = { id: 'real', title: 'A letter', workflow: 'take-back', input: { order: 'A-48213' }, answers: [{ step: 'ask-letter', value: { letter, note: 'Frau Haferkamp calls again.' } }], expect: { result: 'read', output: ['${output.days} == 14'] } }
  const { test: made, text } = await again(pkg, one)
  expect(made.answers).toEqual([{ step: 'ask-letter', by: 'role:post-lead', value: { letter: { name: 'Kündigung Muster.PDF', text: 'Bitte nehmen Sie das Gerät binnen 14 Tagen zurück.\nAda Muster, Beispielallee 1, 10001 Musterstadt' }, note: 'Frau Muster calls again.' } }])
  expect(text).not.toMatch(/haferkamp|petra|linden|50667|köln|48213|file-/i)

  const photo = await again(pkg, { ...one, answers: [{ step: 'ask-letter', value: { letter: { name: 'Foto.jpg' } } }], expect: { result: 'read' } })
  expect([photo.notes, photo.test.answers![0]!.value]).toEqual([['file_without_text'], { letter: { name: 'Foto.jpg' } }])
}, 90_000)

test('what the agent remembered of this customer, and not what it has written down in this case', async () => {
  const pkg = exampleWith('refund', ['agents/letter-reader.yaml', 'budget:\n', 'memory:\n  about: customerId\n  what: What the letters of this customer mean.\n  keep: 90d\nbudget:\n'])
  world.model.script = (asked) => {
    const [memory, kept, ...answers] = asked.answers
    if (memory === undefined) return { tool: 'recall', input: { words: 'usual' } }
    if (kept === undefined) return { tool: 'remember', input: { text: 'Wrote again about a lamp.' } }
    return readsLetters({ ...asked, answers, input: { ...asked.input, letter: `${String(asked.input.letter)} ${/the invoice (inv-\d+)/.exec(memory)?.[1] ?? ''}` } })
  }
  const small = pkg.tests['small-refund']!
  const memory = [{ agent: 'letter-reader', about: 'cus-1', text: 'With "the usual one" Petra Haferkamp means the invoice inv-1.' }]
  const { test: made, text } = await again(pkg, { ...small, memory, input: { ...small.input, letter: 'The usual one arrived broken. I want my money back. Petra Haferkamp' } })
  expect(made.memory).toEqual([{ agent: 'letter-reader', about: made.input.customerId as string, text: expect.stringMatching(/^With "the usual one" Ada Muster means the invoice inv-\d+\.$/) as unknown as string }])
  expect(text).not.toMatch(/haferkamp|Wrote again/i)
}, 90_000)

test('what a workflow had kept before, and what it keeps afterwards', async () => {
  const letters = packageOf(lettersFiles())
  const own = world.settings(withFeatures('memory'))
  const made = Object.fromEntries(await Promise.all(Object.values(letters.tests).map(async (one) => [one.id, (await again(letters, one, own)).test] as const)))
  // the numbers of the letters are other ones and stand in the same order, and how many a customer has written is a count
  const { input, kept, expect: after } = made['after-the-last-one']!
  const letters4 = input.letters as Array<{ number: number; customer: string }>
  const [first, third, second, last] = letters4.map(({ number }) => number)
  const [known, , , other] = letters4.map(({ customer }) => customer)
  expect([first! < second!, second! < third!, third! < last!, first === 107, known === 'C-1', known === letters4[1]!.customer, known === other]).toEqual([true, true, true, false, false, true, false])
  expect(kept).toEqual(expect.arrayContaining([{ name: 'last-letter', is: first }, { name: 'seen', has: ['paper-a'] }, { name: 'letters-of-customer', workflow: 'one-letter', key: known, is: 4 }, { name: 'customers', workflow: 'one-letter', is: [known] }]))
  // five letters are done at once, so the fingerprints were kept in the order in which they came
  const inOrder = after.kept!.map((one) => ('has' in one && one.has ? { ...one, has: [...one.has].sort() } : one))
  expect(inOrder).toEqual(expect.arrayContaining([{ name: 'last-letter', is: last }, { name: 'seen', has: ['paper-b', 'paper-c'] }, { name: 'letters-of-customer', workflow: 'one-letter', key: known, is: 5 }, { name: 'letters-of-customer', workflow: 'one-letter', key: other, is: 1 }, { name: 'customers', workflow: 'one-letter', has: [other] }]))
}, 120_000)

describe('documents that were searched', () => {
  test('the approved pages of a SharePoint, for the person who may see them', async () => {
    world.model.script = readsTheHandbook
    const rules = { title: 'Rules for devices', text: '# Phones\nA phone may cost up to 600 euros.\n\n# Laptops\nA laptop may cost up to 1500 euros. Ask Petra Haferkamp.\n', version: '3.0', approved: { owner: 'role:it-lead', until: '2027-06-30' } }
    const { test: made } = await again(handbookWith({}), {
      id: 'real', title: 'A laptop', workflow: 'order-device', at: '2027-03-04T09:00:00Z', person: { account: 'mia.member' }, start: { handbook: [rules] }, input: { requestId: 'R-48213', kind: 'laptop', price: '1400.00', country: 'DE' },
      answers: [{ step: 'order', by: 'role:it-lead', answer: 'yes', after: '2h' }], expect: { result: 'ordered', actions: [{ action: 'order-device', times: 1 }] },
    } as PackageTest, withConnection(handbookSettings(world.systems.url)))
    const [page] = made.start!.handbook as [{ title: string; text: string; version: string; approved: { owner: string; until: string } }]
    expect(page).toMatchObject({ title: 'Rules for devices', version: '3.0', approved: { owner: 'role:it-lead', until: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) } })
    expect(page.approved.until).not.toBe('2027-06-30')
    expect(page.text).toContain('A laptop may cost up to 1500 euros. Ask Ada Muster.')
    expect(made.person).toEqual({ account: 'person' })
  }, 90_000)

  test('a knowledge base of the area', async () => {
    const folder = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/knowledge')
    const pkg = packageOf([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(folder, file), 'utf8')]))
    world.model.script = ({ tools, input, asked: [question = ''], answers }: Asked): ScriptAnswer => {
      const rule = (text: string) => /[^.\n]*refunded with (\d+) percent[^.\n]*/.exec(text)
      if (!tools.includes('find-rule')) {
        const found = rule(question.slice(question.indexOf('</data-')))
        return { says: { percent: found && { value: Number(found[1]), quote: found[0].trim() } } }
      }
      if (answers.length === 0) return { calls: ['find-rule', 'look-into-handbook'].map((tool) => ({ tool, input: { question: String(input.question) } })) }
      const [rules = '', handbook = ''] = answers.map((answer) => (answer.startsWith('<data-') ? (dataIn(answer) as unknown as Array<{ text: string }>).map(({ text }) => text).join('\n') : ''))
      return { says: { percent: Number(rule(rules)?.[1] ?? 0), answer: handbook || 'Nothing stands in the handbook.' } }
    }
    const { test: made } = await again(pkg, pkg.tests['late-by-the-real-rules']!)
    expect(made.start).toEqual({
      rules: [{ title: 'Rules for refunds', text: expect.stringContaining('refunded with 30 percent of its price.'), changed_at: expect.any(String) }],
      handbook: [{ title: 'Handbook of the shop', text: expect.stringContaining('hears of the refund by email on the same day.') }],
    } as never)
  }, 90_000)
})

test('a run for a person with an account of their own', async () => {
  const desk = deskWith()
  for (const id of ['mia', 'later']) {
    const { test: made } = await again(desk, desk.tests[id]!, withConnection(deskSettings(world.systems.url)))
    expect([id, made.person?.account, made.start]).toEqual([id, 'person', undefined])
  }
}, 90_000)

test('the functions of a worker, which is not there when the test runs', async () => {
  const pkg = returnsPackage()
  const own = world.settings((text) => text.replace(LEDGERLY, `      ledger: { kind: worker, test: { worlds: "${world.systems.url}/_dev/worlds", system: ledgerly } }\n`).replace('development:\n', 'development:\n  workerKey: { env: WORKER_KEY }\n'))
  door = TestWorkers.open({ settings: own, log: jsonLog(() => {}) })
  worker = startWorker({ address: door!.address, key: KEY, connection: 'ledger', functions: ledgerFunctions({}), log: () => {}, stopsAtSignals: false })
  worker.ended.catch(() => {})
  for (const one of Object.values(pkg.tests)) {
    const { test: made } = await again(pkg, one, own)
    expect(made.recorded!.map(({ read, action, function: name }) => read ?? action ?? name)).toContain('shareOf')
  }
}, 90_000)
