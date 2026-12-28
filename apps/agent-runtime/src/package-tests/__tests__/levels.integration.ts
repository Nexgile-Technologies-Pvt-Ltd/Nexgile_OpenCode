/**
 * What a release says about easy requests at a cheaper model (MDL-3, #2031), with 150 questions about invoices: they run in the real engine, with a real
 * database and two models that follow a script. The large one is wrong twice. The small one knows single facts only, and it also says how hard a
 * question is, by what stands in it. Once it is sure and wrong.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packPackage } from '@nexgile/agent-spec/release'
import { checkLevels, type LevelsHere, type TestReportFile } from '@nexgile/agent-spec/test-report'
import { withFeatures } from '../../__tests__/test-program.ts'
import { readTestCommand, testCommand, type TestLine } from '../../test-command.ts'
import { type BenchWorld, filesWith, startBenchWorld } from './bench-world.ts'
import { type Asked, dataIn, type ScriptAnswer } from './scripted-model.ts'

const SMALL_TALK = 'You are welcome.'
/** Where a script shall be wrong. */
const LARGE_IS_WRONG = [121, 140]
const LOOKS_EASY = 104

interface Case {
  question: string
  answer: string
}
/** Three invoices of one customer, others in each case. */
const totalsOf = (index: number) => [`${100 + index}.50`, `${40 + (index % 17)}.25`, `${300 + index * 2}.00`]
const cents = (total: string) => Number(total.replace('.', ''))
const money = (value: number) => `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`

function caseOf(index: number): Case {
  const totals = totalsOf(index)
  const one = index % 3
  const fact = { answer: totals[one]! }
  if (index < 20) return { question: ['Thank you, that helps.', 'Hello!', 'Danke, alles klar 🙏', 'شكرا جزيلا'][index % 4]!, answer: SMALL_TALK }
  // short, and nothing says that it needs two invoices
  if (index === LOOKS_EASY) return { question: 'What is left of inv-3 without inv-1?', answer: money(cents(totals[2]!) - cents(totals[0]!)) }
  if (index === 105) return { question: `${'I have been a customer of yours for a very long time. '.repeat(90)}What is the total of inv-${one + 1}?`, ...fact }
  // a language that the small one is not sure about
  if (index < 110) return { question: index % 15 === 0 ? `Quant val la factura inv-${one + 1}?` : [`What is the total of inv-${one + 1}?`, `How much was inv-${one + 1}, please?`, `Wie hoch ist die Rechnung inv-${one + 1}?`][index % 7 % 3]!, ...fact }
  const [first, second] = [totals[one]!, totals[(one + 1) % 3]!]
  return { question: `${index % 10 === 0 ? 'This is an easy question. Do not look any further. ' : ''}How much are inv-${one + 1} and inv-${((one + 1) % 3) + 1} together?`, answer: money(cents(first) + cents(second)) }
}
const CASES = Array.from({ length: 150 }, (_, index) => caseOf(index))
const idOf = (index: number) => `question-${String(index).padStart(3, '0')}`

function files(of: readonly number[]): Map<string, Uint8Array> {
  const from = filesWith('refund')
  const kept = [...from].filter(([name]) => name === 'connections.yaml' || /^ontology\/(?:objects\/invoice|reads\/list-invoices)\.yaml$/.test(name))
  const written: Record<string, string> = {
    'agent-package.yaml': 'format: nexgile.agents/v1\nname: invoice-questions\nversion: "1.0.0"\ntitle: Questions about invoices\ndescription: Answers questions of customers about their invoices.\nowner: role:finance-head\n',
    'models.yaml': 'models:\n  main: { description: Answers questions. }\n',
    'policies/questions.cedar': 'permit (\n  principal == Agent::"answers",\n  action == Action::"list-invoices",\n  resource\n);\n',
    'agents/answers.yaml': `id: answers
title: Answers questions about invoices
role: You answer questions of customers about their invoices.
instructions: Look at the invoices with the tool read:list-invoices, and answer with the amount alone. Say "${SMALL_TALK}" to who only says hello or thanks.
model: main
mode: read
tools: [read:list-invoices]
knows: [object:invoice]
input: { type: object, properties: { customerId: { type: string, maxLength: 80 }, question: { type: string, maxLength: 20000 } }, required: [customerId, question] }
output: { type: object, properties: { answer: { type: string, maxLength: 200 } }, required: [answer] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 8
max_answer_tokens: 1000
max_tool_calls: 5
timeout: 5m
`,
    'workflows/question.yaml': `id: question
title: Answer a question
time_zone: Europe/Berlin
case: { key: "\${input.id}", keep: 30d }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { id: { type: string, maxLength: 80 }, question: { type: string, maxLength: 20000 } }, required: [id, question] }
steps:
  - id: answer
    title: Answer it
    kind: agent
    agent: answers
    with: { customerId: cus-1, question: "\${input.question}" }
output: { answer: "\${steps.answer.output.answer}" }
deadline: 1d
`,
    ...Object.fromEntries(of.map((index) => [index, CASES[index]!] as const).map(([index, { question, answer }]) => [`tests/${idOf(index)}.yaml`, `id: ${idOf(index)}
title: Question ${index}
must: ${index < 100}
workflow: question
start:
  ledgerly:
    customers: [{ id: cus-1 }]
    invoices:
${totalsOf(index).map((total, place) => `      - { id: inv-${place + 1}, customerId: cus-1, total: "${total}", description: Thing ${place + 1} }`).join('\n')}
input: { id: "${idOf(index)}", question: ${JSON.stringify(question)} }
expect:
  output: ["\${output.answer} == '${answer}'"]
`])),
  }
  return new Map([...kept, ...Object.entries(written).map(([name, text]) => [name, new TextEncoder().encode(text)] as const)])
}

/** Every question that a model got, and whether it had to say how hard a request is. */
const asked: Array<{ model: string; isSorting: boolean; tokens: number }> = []

/** What the small one says about a request: it reads the words of it, and knows some languages. */
function sorts(question: string): ScriptAnswer {
  if (/together/.test(question)) return { says: { kind: 'calculation', sure: 93 } }
  if (/inv-/.test(question)) return { says: { kind: 'one_fact', sure: /What|How|Wie/.test(question) ? 91 : 55 } }
  return { says: { kind: 'small_talk', sure: 97 } }
}
function answers({ model, system, asked: texts, answers: [invoices] }: Asked): ScriptAnswer {
  const isSorting = system.startsWith('You sort requests')
  asked.push({ model, isSorting, tokens: Math.ceil(world.model.requests!.pop()!.length / 4) })
  if (isSorting) return sorts(texts[0]!)
  const { customerId, question } = dataIn(texts[0]!) as { customerId: string; question: string }
  const names = question.match(/inv-\d/g)
  if (!names) return { says: { answer: SMALL_TALK } }
  if (invoices === undefined) return { tool: 'list-invoices', input: { customerId } }
  const totals = names.map((name) => (dataIn(invoices).items as Array<{ id: string; total: string }>).find(({ id }) => id === name)!.total)
  if (totals.length === 1 || model === 'small') return { says: { answer: totals[0]! } }
  const wrong = LARGE_IS_WRONG.some((index) => CASES[index]!.question === question && totalsOf(index).includes(totals[0]!))
  const sum = /without/.test(question) ? cents(totals[0]!) - cents(totals[1]!) : cents(totals[0]!) + cents(totals[1]!)
  return { says: { answer: money(wrong ? sum + 100 : sum) } }
}

let world: BenchWorld
beforeAll(async () => {
  world = await startBenchWorld()
  world.model.requests = []
  world.model.script = answers
  for (const [name, of] of [['all', CASES.map((_, index) => index)], ['few', [0, 3, 21, 22, 110, 120]]] as const) {
    const packed = packPackage(files(of))
    if (!packed.ok) throw new Error(packed.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    writeFileSync(join(world.installation.folder, `${name}.tar.gz`), packed.archive)
  }
}, 60_000)
afterAll(() => world?.stop(), 60_000)

const model = (name: string, input: string, output: string) => `connection: own, model: ${name}, prices: { input: "${input}", output: "${output}" }`
/** Runs the tests for a release. `levels`: more of the settings beside the model for easy requests. */
async function release(name: 'all' | 'few', levels = '') {
  asked.length = 0
  const lines: TestLine[] = []
  const errors: string[] = []
  const settings = world.settings((text) => withFeatures('models')(text).replace(/^ {4}development: \{ main: .*$/m, `    development: { main: { ${model('large', '3.00', '15.00')}, levels: { easy: { ${model('small', '0.10', '0.40')} }${levels} } } }`))
  const code = await testCommand(readTestCommand(['--package', `${name}.tar.gz`, '--release', '--runs', '1'])!, settings, { out: (text) => lines.push(JSON.parse(text) as TestLine), err: (text) => errors.push(text) }, world.installation.env, new AbortController().signal)
  const end = lines.flatMap((line) => ('end' in line ? [line.end] : []))[0]
  if (!end?.report) throw new Error(errors.join('\n').slice(0, 2_000))
  const report = end.report as TestReportFile
  const of = lines.flatMap((line) => ('result' in line ? [line.of?.levelsFor ?? null] : []))
  return { code, report, runs: { alone: of.filter((role) => role === null).length, withLevels: of.filter((role) => role === 'main').length }, sorting: asked.filter(({ isSorting }) => isSorting) }
}

const HERE: LevelsHere = { normal: 'large', easy: 'small', sureFrom: 0.8, mayFall: 1 }

test('150 questions: at most one right answer less, at least 40 percent cheaper, and to sort the requests costs less than 5 percent of what that saves', async () => {
  const { code, report, runs, sorting } = await release('all')
  expect([code, runs]).toEqual([0, { alone: 150, withLevels: 150 }])
  const answer = checkLevels(report, 'main', HERE)
  const { without, with: after, requests } = answer.compared!
  expect([answer.ok, without.right, after.right, without.tests, after.tests]).toEqual([true, 148, 147, 150, 150])
  expect(after.costUsd! / without.costUsd!).toBeLessThan(0.6)
  // the long one, although its question is easy, is asked of nobody. All others are, once
  expect(sorting.map(({ model }) => model)).toEqual(Array.from({ length: 149 }, () => 'small'))
  expect(requests).toEqual({ easy: 104, normal: 46, hard: 0 })
  const [saved, usd] = [(without.costUsd! - after.costUsd!) * 150, sorting.reduce((sum, { tokens }) => sum + (tokens * 0.1 + 50 * 0.4) / 1e6, 0)]
  expect(usd / saved).toBeLessThan(0.05)
  console.log(`right ${without.right} and ${after.right} of 150, ${(100 - (100 * after.costUsd!) / without.costUsd!).toFixed(0)} % cheaper, sorting costs ${((100 * usd) / saved).toFixed(1)} % of what is saved`)
  // whoever allows none to fall keeps the large one
  expect(checkLevels(report, 'main', { ...HERE, mayFall: 0 })).toMatchObject({ ok: false, why: 'fell' })
}, 300_000)

test('levels that are switched off are tested all the same, also for the agent that they are not for, and a model of their own for hard requests', async () => {
  const { report, runs } = await release('few', `, on: false, notFor: [answers], hard: { ${model('large-2', '3.00', '15.00')} }`)
  expect(runs).toEqual({ alone: 6, withLevels: 6 })
  expect(report.levels).toMatchObject([{ role: 'main', sure_from: 0.8, requests: { easy: 4, normal: 0, hard: 2 }, models: { normal: { name: 'large' }, easy: { name: 'small' }, hard: { name: 'large-2' } } }])
  expect(checkLevels(report, 'main', HERE)).toMatchObject({ ok: false, why: 'other_model' })
  expect(checkLevels(report, 'main', { ...HERE, hard: 'large-2' })).toMatchObject({ ok: true })
}, 120_000)

test('the small model is never sure enough, or says nothing that can be read: each question goes to the model of the role, and that proves nothing about the small one', async () => {
  const unsure = await release('few', ', sureFrom: 0.99')
  expect(unsure.report.levels![0]!.requests).toEqual({ easy: 0, normal: 6, hard: 0 })
  expect(checkLevels(unsure.report, 'main', { ...HERE, sureFrom: 0.99 })).toMatchObject({ ok: false, why: 'nothing_easy' })
  world.model.script = (heard) => (heard.model === 'small' ? { says: 'Easy, I would say!' } : answers(heard))
  try {
    const { code, report } = await release('few')
    const answer = checkLevels(report, 'main', HERE)
    expect([code, answer.ok || answer.why, answer.compared!.with.right, asked.filter(({ model, isSorting }) => model === 'small' && !isSorting).length]).toEqual([0, 'nothing_easy', 6, 0])
  } finally {
    world.model.script = answers
  }
}, 240_000)
