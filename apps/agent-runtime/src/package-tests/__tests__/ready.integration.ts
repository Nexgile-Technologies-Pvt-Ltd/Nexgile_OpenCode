/**
 * The ready projects for one industry (LIB-4) with the program itself: every test that comes with them, with a made-up model that answers what a good one does. Its answers stand in
 * `ready-says/<project>.yaml`, by the test and the agent, and `ready-wrong/<project>.yaml` has the tests in which an agent makes a mistake. So this shows that flows, rules, limits, questions and actions do what the tests say; how well a real model reads is another question.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady, INDUSTRY_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { mistakesOf, sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'

let world: BenchWorld
let bench: ProgramBench
const refused: string[] = []
beforeAll(async () => {
  world = await startBenchWorld()
  world.installation.env.DESK_PASSWORD = DEV_SERVICELY.users['svc.agents'].password
  const desk = `    connections:\n      desk: { kind: servicenow, settings: { url: "${world.systems.urls.servicely}", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_PASSWORD }, test: { worlds: "${world.systems.url}/_dev/worlds", system: servicely } }\n`
  bench = world.bench({ rooms: 60 }, world.settings((text) => text.replace('    connections:\n', desk)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)
beforeEach(() => void refused.splice(0))

test.each([...INDUSTRY_READY_IDS])('%s passes each of its tests', async (id) => {
  const mistakes = mistakesOf(id)
  const read = readPackage(new Map([...(await filesOfReady(id)), ...mistakes.files]))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  // (Questions for a model that judges say nothing here: a made-up one would say yes to all of them)
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = sayingWhatAGoodModelSays(pkg, { ...saysOf(id), ...mistakes.says })
  world.model.script = (asked) => {
    try {
      return script(asked)
    } catch (error) {
      refused.push(String(error))
      return { says: 'This test has no answer for it.' }
    }
  }
  const report = await runTests(bench, pkg, {})
  const bad = report.results.filter(({ result }) => result !== 'passed').map(({ test, result, problem, failures }) => ({ test, result, problem, failures: failures.map(({ check, message }) => `${check}: ${message}`) }))
  expect({ bad, refused }).toEqual({ bad: [], refused: [] })
  expect(report.results.length).toBe(Object.keys(pkg.tests).length)
  expect(isGood(report)).toBeTrue()
}, 300_000)
