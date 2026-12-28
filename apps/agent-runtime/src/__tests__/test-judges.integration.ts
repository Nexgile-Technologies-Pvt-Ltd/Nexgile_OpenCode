/**
 * Judges in `nexgile-agents test` (QUA-1), as somebody has them in a terminal: the built command, this program, and two models over HTTP, one
 * that reads the letters and one that judges. docs/agents/judges.md is the guide.
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { judgesOf, mainPart, readReport } from '@nexgile/agent-spec/test-report'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../infra/dev/fake-business.ts'
import { readsLetters, type Script, startScriptedModel, type ScriptedModelServer } from '../package-tests/__tests__/scripted-model.ts'
import { change } from './dev-shop.ts'
import { devFolders, type DevFolders } from './dev-command.ts'

const EXAMPLE = resolve(import.meta.dir, '../../../../packages/agent-runtime/examples/refund')
const KEY = { LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk }
const TWO = ['small-refund', 'part-of-the-money']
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

/** All that the models that judge were asked, the first text of each call. */
let asked: string[]
const points = (...said: boolean[]): Script => ({ asked: [text] }) => (asked.push(text!), { says: { reason: 'It names the reason', points: said } })
beforeEach(() => {
  asked = []
  Object.assign(model, { script: readsLetters, refuses: null })
  Object.assign(judge, { script: points(true, true), refuses: null, calls: 0 })
})

const settings = (judges = 'made-up-3') => `connections:
  ledgerly:
    kind: http
    settings: { url: "${systems.urls.ledgerly}", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "${systems.url}/_dev/worlds", system: ledgerly }
models:
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
    judges: { kind: openai-compatible, address: "${judge.url}", key: none }
  roles:
    main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } }
    judge: { connection: judges, model: ${judges}, prices: { input: "1.00", output: "2.00" } }
network: { noProxy: [127.0.0.1] }
`
const REASON = `title: The reason is right
question: Does the reason say why the customer wants money back?
scale: { points: [It stands in the letter., It is one word.] }
good_from: 2
of: \${steps.read-letter.output.reason}
for: every_test
`
let made = 0
function example(judges: Record<string, string>, tests: readonly string[] = TWO, text = settings()): string {
  const folder = join(folders.root, `judged-${++made}`)
  cpSync(EXAMPLE, folder, { recursive: true })
  writeFileSync(join(folder, '.nexgile-dev.yaml'), text)
  mkdirSync(join(folder, 'judges'))
  for (const [id, body] of Object.entries(judges)) writeFileSync(join(folder, `judges/${id}.yaml`), `id: ${id}\n${body}`)
  for (const name of readdirSync(join(folder, 'tests'))) if (!tests.includes(name.replace('.yaml', ''))) rmSync(join(folder, 'tests', name))
  return folder
}
const run = (folder: string, ...options: string[]) => folders.call(['test', folder, ...options], KEY)
const jsonOf = ({ error }: { error: string }) => JSON.parse(error.slice(error.search(/^\{$/m)))
/** "for about $0.0123", as a number. */
const expected = (error: string): number => Number(/for about \$([0-9.]*[0-9])/.exec(error)![1])

describe('judges of a package', () => {
  test('a model and a program judge every test. Its cost is said before the start, and the second time it is right within 20 %', async () => {
    const folder = example({ reason: REASON, looks: 'title: Looks at the invoices once\ncheck: { kind: tool, tool: list-invoices, max: 1 }\nfor: every_test\n' })
    const first = await run(folder, '--json')
    const { results, judging, cost_usd: cost } = jsonOf(first)
    expect([first.exit, results.length]).toEqual([0, 2])
    for (const { judges } of results) expect(judges).toEqual([
      { judge: 'looks', title: 'Looks at the invoices once', version: null, result: 1, least: 0, most: 1, goodFrom: 1, good: true, reason: '"list-invoices" was used once.', asked: 0, costUsd: '0' },
      { judge: 'reason', title: 'The reason is right', version: null, result: 2, least: 0, most: 2, goodFrom: 2, good: true, reason: 'It names the reason.', asked: 1, costUsd: expect.stringMatching(/^0\.00\d+$/) },
    ])
    const paid = results.reduce((sum: number, { judges }: { judges: Array<{ costUsd: string }> }) => sum + Number(judges[1]!.costUsd), 0)
    expect(paid).toBeGreaterThan(0)
    expect(Number(cost)).toBeGreaterThan(paid)
    // before the first run nobody knows how long the answers are, so it is about right
    expect(judging).toMatchObject({ judgements: 4, cost_usd: String(Number(paid.toFixed(6))) })
    expect(Number(judging.expected_usd) / paid).toBeWithin(0.5, 2)

    const second = await run(folder, '--runs', '3')
    expect(second.error.indexOf('Models judge the answers: 6 judgements, for about $')).toBeWithin(0, second.error.indexOf('passed small-refund'))
    expect(second.error).toContain(', as the last time.')
    expect(expected(second.error) / (paid * 3)).toBeWithin(0.8, 1.2)
    expect(second.error).toMatch(/\nJudging cost 0\.\d+ US dollars, and 0\.\d+ were expected\.\n/)
    expect(second.error).toContain('What the judges say:\n    Looks at the invoices once: 6 of 6 good\n    The reason is right: 6 of 6 good, 2 of 2 on average\n')
  }, 60_000)

  test('a bad answer fails the test with the points and the reason, and two judges that differ ask a third one', async () => {
    let calls = 0
    judge.script = (one) => points(true, ++calls % 3 === 1)(one)
    const folder = example({ reason: `${REASON}judges: 2\n` }, ['small-refund'])
    const result = await run(folder)
    expect([result.exit, judge.calls]).toEqual([1, 3])
    expect(result.error).toContain('FAILED small-refund: A small refund is booked without a person\n    judge: The reason is right: 1 of 2, and it is good from 2 on. It names the reason. Not true: "It is one word." Three judged it: ')
    // the two are asked at the same moment, so nobody knows which one is the first
    expect(result.error).toMatch(/Three judged it: (?:2 of 2, 1 of 2|1 of 2, 2 of 2), 1 of 2\.\n/)
  }, 60_000)

  test('the model that wrote the answer does not judge it, unless the judge allows it', async () => {
    const same = settings('made-up-1')
    const refused = await run(example({ reason: REASON }, ['small-refund'], same))
    expect(refused.exit).toBe(1)
    expect(refused.error).toContain('COULD NOT RUN small-refund')
    expect(refused.error).toContain('judge_is_writer: "The reason is right" was not judged: The model that judges ("judge") is made-up-1, and it wrote this answer too.')
    expect(judge.calls).toBe(0)
    expect(await run(example({ reason: `${REASON}own_model: allowed\n` }, ['small-refund'], same))).toMatchObject({ exit: 0 })
  }, 60_000)

  test('an answer outside the scale is asked for once more, and then there is no result. A model that is away gives none either, and nobody counts it as 0', async () => {
    judge.script = ({ asked: [text] }) => (asked.push(text!), { says: { reason: 'Very good', points: [true, true, true, true, true] } })
    const folder = example({ reason: REASON }, ['small-refund'])
    const outside = jsonOf(await run(folder, '--json')).results[0]
    expect([outside.result, judge.calls]).toEqual(['could_not_run', 2])
    expect(outside).toMatchObject({ problem: { code: 'judge_unclear' }, judges: [{ result: null, good: null, asked: 2 }] })
    judge.refuses = 400
    expect(jsonOf(await run(folder, '--json')).results[0]).toMatchObject({ result: 'could_not_run', problem: { code: 'judge_away' }, judges: [{ result: null }] })
  }, 60_000)

  test('what the area hides, no model that judges sees, no result repeats it, and a program looks at the true value', async () => {
    const address = 'rosa.lind@example.test'
    const folder = example({
      letter: 'title: The letter\nquestion: Is it a letter?\nscale: yes_no\nsees: [input, instructions, sources]\nof: ${input.letter}\nfor: every_test\n',
      address: `title: Names its address\ncheck: { kind: contains, words: [${address}] }\nof: \${input.letter}\nfor: every_test\n`,
      other: 'title: Names another address\ncheck: { kind: pattern, pattern: "^no such letter$" }\nof: ${input.letter}\nfor: every_test\n',
    }, ['small-refund'], `content: { places: { input: { email: hide } } }\n${settings()}`)
    change(join(folder, 'tests/small-refund.yaml'), 'I want my money back.', `I want my money back. Write to ${address}.`)
    judge.script = ({ asked: [text] }) => (asked.push(text!), { says: { reason: 'It is one', yes: true } })
    const result = await run(folder, '--json')
    expect(jsonOf(result).results[0].judges.map(({ judge: id, good }: { judge: string; good: boolean }) => [id, good])).toEqual([['address', true], ['letter', true], ['other', false]])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain('The lamp arrived broken')
    expect(asked[0]).toContain('Find out for which invoice the customer wants money back')
    expect([asked[0]!.includes(address), result.error.includes(address)]).toEqual([false, false])
  }, 60_000)
})

test('the report of a release has what each judge said, the model that judged, and the same judges looked at the version of before', async () => {
  const folder = example({ reason: REASON }, ['small-refund'])
  const report = `${folder}.report.json`
  const before = example({}, ['small-refund'])
  const result = await run(folder, '--report', report, '--before', before, '--by', 'person:mia@acme.test')
  expect(result.exit).toBe(0)
  expect(result.error).toContain('Models judge the answers: 6 judgements')
  const read = readReport(readFileSync(report))
  if (!read.ok) throw new Error(read.message)
  const { cases, models } = mainPart(read.report)
  expect(models).toMatchObject({ main: { name: 'made-up-1' }, judge: { name: 'made-up-3' } })
  expect(cases[0]!.runs.map(({ judges }) => judges)).toEqual(Array.from({ length: 3 }, () => [{ judge: 'reason', title: 'The reason is right', result: 2, least: 0, most: 2, good_from: 2, reason: 'It names the reason.', asked: 1, cost_usd: expect.any(String) }]))
  expect(judgesOf(cases)).toMatchObject([{ judge: 'reason', judged: 3, good: 3, none: 0, average: 2 }])
  expect(asked).toHaveLength(6)
}, 60_000)
