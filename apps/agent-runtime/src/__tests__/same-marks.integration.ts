/**
 * A judge that is a program (EVA-5) gives an answer the same mark for the same reason wherever it judges: in `nexgile-agents test`, when somebody tries it in Studio, and in the sample of a day. A hundred
 * bills, twenty of them with a planted mistake, and the program in both languages: 200 marks at each of the three places.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { DEFAULT_CONTENT_POLICY } from '@nexgile/agent-runtime/content-checks'
import { madeInvoices, PLANTED } from '@nexgile/agent-runtime/code/testing'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { beginWith, seenByProgram } from '@nexgile/agent-spec/judges'
import type { StudioLinkOrder } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { createStudioJudging } from '../studio-judging.ts'
import { readsBills, writeBills } from './bills-package.ts'
import { call } from './callers.ts'
import { devFolders, type DevFolders } from './dev-command.ts'
import { answeringBoxes } from './made-up-boxes.ts'
import { answered, lettersIn, MovedClock, morningAfter, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

const all = madeInvoices()
const numbers = all.map(({ invoice }) => invoice.number)
const testOf = (number: string): string => number.toLowerCase()
const { programs, values } = beginWith('sums')
const LANGUAGES = { sums: 'python', again: 'javascript' } as const
type Name = keyof typeof LANGUAGES
const NAMES = Object.keys(LANGUAGES) as Name[]
const judgeFile = (name: Name) => `id: ${name}\ntitle: Sums are right\ncode: { language: ${LANGUAGES[name]}, script: ${name}, values: ${JSON.stringify(values)} }\nsees: []\nfor: every_test\n`
/** The marks and reasons at one place, by judge and bill. */
type Marks = Record<Name, Record<string, [mark: number | null, reason: string]>>
const marksBy = (of: (name: Name, number: string) => [number | null, string]): Marks =>
  Object.fromEntries(NAMES.map((name) => [name, Object.fromEntries(numbers.map((number) => [number, of(name, number)]))])) as Marks

const world = new QualityWorld()
const boxes = new ProcessBoxes()
let service: Awaited<ReturnType<typeof answeringBoxes>>
let folders: DevFolders
let folder = ''
let t: TestInstallation
let program: Program
beforeAll(async () => {
  ;[folders, service] = await Promise.all([devFolders(), answeringBoxes((asked) => boxes.run(asked))])
  world.writer.script = readsBills(Object.fromEntries(all.map(({ invoice }) => [invoice.number, invoice as unknown as JsonObject])))
  folder = writeBills(join(folders.root, 'bills'), {
    tests: [], files: {
      'judges/dates.yaml': null, 'scripts/dates.js': null, 'judges/shape.yaml': null, 'scripts/shape.py': null,
      'judges/sums.yaml': judgeFile('sums'), 'scripts/sums.py': programs.python, 'judges/again.yaml': judgeFile('again'), 'scripts/again.js': programs.javascript,
      'workflows/letter.yaml': `id: letter
title: Read a bill
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 2000 } }, required: [number, letter] }
steps:
  - { id: read, title: Read it, kind: agent, agent: bill-reader, with: { bill: "\${input.letter}" } }
  - { id: done, title: Done, kind: end, result: read }
deadline: 1d
`,
      ...Object.fromEntries(numbers.map((number) => [`tests/${testOf(number)}.yaml`, `id: ${testOf(number)}\ntitle: ${number}\nagent: bill-reader\ninput: { bill: ${number} }\nexpect: { output: ["len(\${output.lines}) > 0"] }\n`])),
    },
  })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await Promise.all([world.stop(), service?.stop(), folders?.remove()])
})

/** `nexgile-agents test`, as somebody has it in a terminal. */
async function inTheCommand(): Promise<Marks> {
  writeFileSync(join(folder, '.nexgile-dev.yaml'), `models:
  connections: { own: { kind: openai-compatible, address: "${world.writer.url}", key: none } }
  roles: { main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } } }
network: { noProxy: [127.0.0.1] }
${service.settings}`)
  const { error } = await folders.call(['test', folder, '--json'], service.env)
  const { results } = JSON.parse(error.slice(error.search(/^\{$/m))) as { results: Array<{ test: string; judges: Array<{ judge: string; result: number | null; reason: string }> }> }
  return marksBy((name, number) => {
    const said = results.find((one) => one.test === testOf(number))!.judges.find(({ judge }) => judge === name)!
    return [said.result, said.reason]
  })
}

/** The sample of a day in the running program. */
async function inTheSample(): Promise<Marks> {
  const clock = new MovedClock(Date.parse('2027-02-01T09:00:00Z') - Date.now())
  const quality = { bills: { package: 'bills', agent: 'bill-reader', judges: NAMES.map((judge) => ({ judge })), percent: 100, atMost: all.length, money: '1.00', warnUnder: 1 } }
  const settings = world.settings(quality, ['quality', 'settings', 'sealed_box'])
  t = await createInstallation((base) => `${settings(base)}${service.settings}`)
  program = await t.start({ clock, qualityTimes: { everyMs: 25, roundEveryMs: 50 }, env: Object.assign(t.env, service.env) })
  const { olga } = await peopleOf(program)
  await program.runtime.code.turn('finance', true, 'The judges of the bills are programs', { kind: 'person', id: 'test' })
  // without what the test command keeps for itself
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).filter((path) => !path.slice(folder.length + 1).startsWith('.'))
  await lettersIn(program, new Map(files.map((path) => [path.slice(folder.length + 1), new Uint8Array(readFileSync(path))])))
  const runs = await answered(program, olga, numbers)
  clock.goTo(morningAfter(clock.now()))
  await until('all are judged', async () => ((await t.owner`select count(*)::int as n from quality_runs where state = 'judged'`) as [{ n: number }])[0].n === all.length, 60_000)
  const said = await Promise.all(runs.map(async (run) => (await call(program, olga, 'GET', `/api/v1/areas/finance/runs/${run}/quality`)).body.judged[0].judges as Array<{ id: string; result: number | null; reason: string }>))
  return marksBy((name, number) => {
    const { result, reason } = said[numbers.indexOf(number)]!.find(({ id }) => id === `judge:${name}`)!
    return [result, reason]
  })
}

/** What Studio gets back when somebody presses "Try it". */
async function inStudio(): Promise<Marks> {
  const judging = createStudioJudging({
    areaSettings: { of: () => ({}) } as never, models: { call: () => Promise.reject(new Error('no model is asked')) }, content: { policyOf: () => DEFAULT_CONTENT_POLICY },
    code: program.runtime.code, log: { info: () => {}, warn: () => {}, error: () => {} } as never,
  })
  const over = new AbortController().signal
  const said = Object.fromEntries(await Promise.all(NAMES.map(async (name) => {
    const answers = all.map(({ invoice }, index) => ({ id: String(index), answer: JSON.stringify(invoice), data: seenByProgram([], { output: invoice as unknown as JsonObject, known: null, input: {}, instructions: '', sources: [], work: {} }) }))
    const file = { id: name, title: 'Sums are right', code: { language: LANGUAGES[name], script: name, values }, sees: [] }
    const order = { do: 'judge', id: `order-${name}`, area: 'finance', judge: file, program: programs[LANGUAGES[name]], answers, times: 1 } as unknown as Extract<StudioLinkOrder, { do: 'judge' }>
    return [name, (await judging({ order, stopped: over, closing: over, leaving: over } as never)).answers] as const
  })))
  return marksBy((name, number) => {
    const [{ result, reason }] = (said[name] as Array<{ id: string; said: unknown }>).find(({ id }) => id === String(numbers.indexOf(number)))!.said as [{ result: number | null; reason: string }]
    return [result, reason]
  })
}

test('0 of 200 marks differ between the test command, Studio and the sample of a day', async () => {
  const [command, sample] = await Promise.all([inTheCommand(), inTheSample()])
  const studio = await inStudio()
  for (const name of NAMES) expect(numbers.filter((number) => command[name][number]![0] === 0)).toEqual(all.flatMap(({ invoice, planted }) => (planted === null ? [] : [invoice.number])))
  expect(Object.values(command.sums).filter(([mark]) => mark === 0)).toHaveLength(PLANTED)
  expect(studio).toEqual(command)
  expect(sample).toEqual(command)
  expect(command.again).toEqual(command.sums)
})
