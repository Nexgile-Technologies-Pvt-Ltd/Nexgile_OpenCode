/**
 * The ready projects (LIB-1 and those for one industry, LIB-4) with the program itself: every test that comes with them, with a made-up model that answers what a good one does. Its answers stand in
 * `ready-says/<project>.yaml`, by the test and the agent, and `ready-wrong/<project>.yaml` has the tests in which an agent makes a mistake. So this shows that flows, rules, limits, questions and actions do what the tests say; how well a real model reads is another question.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady, OWN_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { Agent, AgentPackage } from '@nexgile/agent-spec/schema'
import { holdsRows, writeShort } from '@nexgile/agent-spec/short-table'
import { helpsAtTheDesk } from './help-desk-says.ts'
import { type ReadyBench, startReadyBench } from './ready-bench.ts'
import { mistakesOf, sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'

let ready: ReadyBench
const refused: string[] = []
beforeAll(async () => {
  ready = await startReadyBench()
}, 60_000)
afterAll(async () => {
  await ready?.stop()
}, 60_000)
beforeEach(() => void refused.splice(0))

/** Every agent gets its lists in the short form, and writes its answer in it (docs/agents/short-lists.md). */
const inShort = (agent: Agent): Agent => ({ ...agent, lists: { as: 'table', ...(!agent.chat && holdsRows(agent.output) && { answer: 'table' as const }) } })
let [readTables, wroteTables] = [0, 0]

// (the project that repairs mistakes in code needs workbenches: ready-repair.integration.ts)
const IDS = OWN_READY_IDS.filter((id) => id !== 'repair-mistake')
test.each(['as JSON', 'in the short form'].flatMap((form) => IDS.map((id) => [id, form] as const)))('%s passes each of its tests, with its lists %s', async (id, form) => {
  const mistakes = mistakesOf(id)
  const read = readPackage(new Map([...(await filesOfReady(id)), ...mistakes.files]))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const model = form === 'as JSON' ? read.package.model : { ...read.package.model, agents: Object.fromEntries(Object.values(read.package.model.agents).map((agent) => [agent.id, inShort(agent)])) }
  // (Questions for a model that judges say nothing here: a made-up one would say yes to all of them)
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = id === 'help-desk' ? helpsAtTheDesk : sayingWhatAGoodModelSays(pkg, { ...saysOf(id), ...mistakes.says })
  ready.world.model.script = async (asked) => {
    try {
      if ([asked.system, ...asked.asked, ...asked.answers].some((text) => /^ *(?:- )?"?[\w-]*"?\[\d+\]\{.+\}:$/m.test(text))) readTables++
      const answer = await script(asked)
      if (!asked.system.includes('Write it in a short form') || !('says' in answer) || typeof answer.says === 'string') return answer
      wroteTables++
      return { says: writeShort(answer.says) }
    } catch (error) {
      refused.push(String(error))
      return { says: 'This test has no answer for it.' }
    }
  }
  const report = await runTests(ready.bench, pkg, {})
  const bad = report.results.filter(({ result }) => result !== 'passed').map(({ test, result, problem, failures }) => ({ test, result, problem, failures: failures.map(({ check, message }) => `${check}: ${message}`) }))
  expect({ bad, refused }).toEqual({ bad: [], refused: [] })
  expect(report.results.length).toBe(Object.keys(pkg.tests).length)
  expect(isGood(report)).toBeTrue()
}, 300_000)

test('and their agents had tables to read, and wrote some', () => {
  expect(readTables).toBeGreaterThan(0)
  expect(wroteTables).toBeGreaterThan(0)
})
