/**
 * The ready projects (LIB-1 and those for one industry, LIB-4) with the program itself: every test that comes with them, with a made-up model that answers what a good one does. Its answers stand in
 * `ready-says/<project>.yaml`, by the test and the agent, and `ready-wrong/<project>.yaml` has the tests in which an agent makes a mistake. So this shows that flows, rules, limits, questions and actions do what the tests say; how well a real model reads is another question.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady, OWN_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { COMMENT_KEYS, withComments } from './comment-connections.ts'
import { withDesk } from './desk-connection.ts'
import { helpsAtTheDesk } from './help-desk-says.ts'
import { mistakesOf, sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'
import { VISIT_KEYS, withVisits } from './visit-connections.ts'

let world: BenchWorld
let apps: FakeApps
let bench: ProgramBench
const refused: string[] = []
beforeAll(async () => {
  ;[world, apps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  Object.assign(world.installation.env, { DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password, ...VISIT_KEYS, ...COMMENT_KEYS })
  bench = world.bench({ rooms: 60 }, world.settings((text) => withComments(apps)(withVisits(apps)(withDesk(world)(text)))))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), apps?.stop()])
}, 60_000)
beforeEach(() => void refused.splice(0))

// (the project that repairs mistakes in code needs workbenches: ready-repair.integration.ts)
test.each(OWN_READY_IDS.filter((id) => id !== 'repair-mistake'))('%s passes each of its tests', async (id) => {
  const mistakes = mistakesOf(id)
  const read = readPackage(new Map([...(await filesOfReady(id)), ...mistakes.files]))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  // (Questions for a model that judges say nothing here: a made-up one would say yes to all of them)
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = id === 'help-desk' ? helpsAtTheDesk : sayingWhatAGoodModelSays(pkg, { ...saysOf(id), ...mistakes.says })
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
