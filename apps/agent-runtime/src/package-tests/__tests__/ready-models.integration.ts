/**
 * Studio proposes a model for an agent (BLD-2), with ten ready projects and the program itself: all three models do the tests of the project, as "Try all three" orders them, and then the
 * proposal is the cheapest one that does them all. The models are made up: which of them can do which work is chosen here, so that the smallest one, the middle one and the largest one are
 * each the first that can. So this shows that the tests decide, and not how good a real model is.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { aboutTokens } from '@nexgile/agent-spec/always-read'
import { filesOfReady, type ReadyId } from '@nexgile/agent-spec/app-store'
import { type PackageFiles, readPackage } from '@nexgile/agent-spec/files'
import { type ChangedText, isOverBudget, levelByRules, type ModelResult, needsOf, type OfferedModel, propose, toTry, withModel } from '@nexgile/agent-spec/pick-model'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { testsOfAgent } from '@nexgile/agent-spec/test-report'
import { type ReadyBench, startReadyBench } from './ready-bench.ts'
import { mistakesOf, sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'

const PRICES = { small: [0.2, 0.8], main: [1, 4], large: [5, 20] } as const
type Role = keyof typeof PRICES
const ROLES = Object.keys(PRICES) as Role[]
const nameOf = (role: Role): string => `made-up-${role}`
const MODELS = ROLES.map((role, line): OfferedModel => ({
  role, model: nameOf(role), writes: true, price: { input: PRICES[role][0], output: PRICES[role][1] }, reads: 200_000, answers: 16_000, tools: true, pictures: true, labels: ['eu'], ends: null, line, firstWordMs: 400 * (line + 1),
}))
/** The agent whose model is asked for, and the weakest model that can do its work. */
const PROJECTS: ReadonlyArray<[ReadyId, agent: string, Role]> = [
  ['it-tickets', 'ticket-reader', 'small'], ['appointment', 'message-reader', 'small'], ['offer', 'request-reader', 'small'], ['street-damage', 'message-reader', 'small'],
  ['application-complete', 'paper-reader', 'main'], ['citizen-questions', 'answer-finder', 'main'], ['plain-letter', 'comparer', 'main'], ['bill-check', 'bill-reader', 'main'],
  ['contract-check', 'clause-finder', 'large'], ['unknown-payment', 'message-reader', 'large'],
]

let ready: ReadyBench
beforeAll(async () => {
  const made = (role: Role) => `${role}: { connection: own, model: ${nameOf(role)}, prices: { input: "${PRICES[role][0]}", output: "${PRICES[role][1]}" } }`
  ready = await startReadyBench((text) => text.replace(/^ {4}development: \{ main: .*$/m, `    development: { ${ROLES.map(made).join(', ')}, reserve: { connection: own, model: made-up-reserve, prices: { input: "1.00", output: "2.00" } } }`))
}, 60_000)
afterAll(async () => {
  await ready?.stop()
}, 60_000)

const half = (all: number[]): number => all.toSorted((a, b) => a - b)[Math.floor(all.length / 2)]!
const resultOf = (model: string, results: TestResult[]): ModelResult => ({
  model, tests: results.length, right: results.filter(({ result }) => result === 'passed').length, runs: results.length, costUsd: results.reduce((sum, { costUsd }) => sum + Number(costUsd), 0) / results.length, ms: half(results.map(({ ms }) => ms)),
})
/** (A made-up model would say yes to every question of a judge) */
function packageOf(files: PackageFiles): AgentPackage {
  const read = readPackage(files)
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  return { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([id, { expect: { judge: _, ...rest }, ...one }]) => [id, { ...one, expect: rest }])) }
}
const changed = (files: PackageFiles, texts: ChangedText[] | null): PackageFiles => new Map([...files, ...texts!.map(({ path, content }) => [path, new TextEncoder().encode(content)] as const)])

test.each(PROJECTS)('%s: the proposal for %s passes the tests, and is the cheapest one that does', async (id, agent, weakest) => {
  const mistakes = mistakesOf(id)
  const files: PackageFiles = new Map([...(await filesOfReady(id)), ...mistakes.files])
  const pkg = packageOf(files)
  const says = sayingWhatAGoodModelSays(pkg, { ...saysOf(id), ...mistakes.says })
  const { role, instructions } = pkg.agents[agent]!
  ready.world.model.script = (asked) => {
    const isMine = asked.system.includes(role.trim()) && asked.system.includes(instructions.trim())
    const its = ROLES.findIndex((one) => nameOf(one) === asked.model)
    return isMine && its >= 0 && its < ROLES.indexOf(weakest) ? { says: 'That is too much for me.' } : says(asked)
  }

  const [needs, rules] = [needsOf(pkg, agent)!, { allowed: null, today: '2027-01-04', rates: { EUR: 1.1 } }]
  const { level } = levelByRules(needs, aboutTokens(instructions))
  const question = { models: MODELS, needs, rules, level, roleNow: pkg.agents[agent]!.model }
  const byRules = propose(question)
  expect([byRules.by, byRules.picked[0]!.role === 'large']).toEqual(['level', false])

  const only = testsOfAgent(pkg, agent).map((one) => one.id)
  expect(only.length).toBeGreaterThan(0)
  const results: ModelResult[] = []
  for (const one of ROLES) results.push(resultOf(nameOf(one), (await runTests(ready.bench, packageOf(changed(files, toTry(files, agent, one))), { only })).results))
  // a model that is strong enough does all of them. Where its price is too much for the budget of the agent, the program ends some of its steps, and Studio has said so before anybody tried
  const isOver = MODELS.map((one) => isOverBudget(one, needs, rules))
  const at = ROLES.indexOf(weakest)
  results.forEach(({ tests, right }, index) => {
    if (index < at) expect([ROLES[index], right < tests]).toEqual([ROLES[index], true])
    else if (right < tests) expect([ROLES[index], isOver[index]]).toEqual([ROLES[index], true])
  })
  expect(results.map(({ costUsd, right }) => costUsd! > 0 || right === 0)).toEqual([true, true, true])

  const { by, picked: [best], reserve } = propose({ ...question, results })
  expect([by, best!.role, best!.costOf1000!.from]).toEqual(['tests', weakest, 'tests'])
  // with it, as it goes into the draft, every test of the project passes
  const taken = packageOf(changed(files, withModel(files, agent, { role: best!.role, reserve: reserve!.role })))
  const report = await runTests(ready.bench, taken, {})
  expect(report.results.filter(({ result }) => result !== 'passed').map((one) => [one.test, one.problem, one.failures])).toEqual([])
}, 300_000)
