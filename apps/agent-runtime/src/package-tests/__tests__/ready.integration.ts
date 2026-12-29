/**
 * The ready projects for one industry (LIB-4) with the program itself: every test that comes with them, with a made-up model that answers what a good one does. Its answers stand in
 * `ready-says/<project>.yaml`, by the test and the agent. So this shows that flows, rules, limits, questions and actions do what the tests say; how well a real model reads is another question.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady, INDUSTRY_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { parse } from 'yaml'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { Script, ToolCall } from './scripted-model.ts'

/** `asks`: the tools that it uses before it answers. A list: one answer for each of several items, and `when_reads` is a part of what it reads. */
interface Said { asks?: ToolCall[]; when_reads?: string; [field: string]: unknown }
type Says = Record<string, Record<string, Said | Said[]>>

const stringsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [])
/** Which test an agent works for: the one of which it reads the longest texts that no other test has, those of the agents before it among them. A test
 * of the agent alone: the one with exactly this input. Where nothing of any test stands in it, it is the test that has no texts of its own. */
export function sayingWhatAGoodModelSays(pkg: AgentPackage, says: Says): Script {
  const agents = Object.values(pkg.agents)
  const textsOf = (id: string, but: string): string[] => [...new Set([...stringsIn(pkg.tests[id]!.input), ...Object.entries(says[id]!).flatMap(([agent, said]) => (agent === but ? [] : stringsIn(said)))])].filter((text) => text.length > 3)
  const byAgent = new Map(agents.map(({ id: agent }) => {
    const tests = Object.keys(says).filter((id) => says[id]![agent]).map((id) => ({ id, texts: textsOf(id, agent), all: [says[id]![agent]!].flat() }))
    return [agent, tests.map(({ texts, ...one }) => ({ ...one, own: texts.filter((text) => !tests.some(({ id, texts: others }) => id !== one.id && others.includes(text))) }))]
  }))
  return ({ system, input, answers }) => {
    const agent = agents.find(({ role, instructions }) => system.startsWith(role.trim()) && system.includes(instructions.trim()))
    if (!agent) throw new Error(`Nobody does this work: ${system.slice(0, 200)}`)
    const read = stringsIn(input).join('\n')
    const alone = Object.values(pkg.tests).find((one) => one.agent === agent.id && isDeepStrictEqual(one.input, input))
    const fits = byAgent.get(agent.id)!.filter(({ id }) => (alone ? id === alone.id : pkg.tests[id]!.agent === undefined)).flatMap(({ id, own, all }) => {
      const much = own.filter((text) => read.includes(text)).join('').length
      const isBare = own.length === 0
      return all.flatMap((said) => (said.when_reads === undefined ? [{ id, said, much, isBare }] : read.includes(said.when_reads) ? [{ id, said, much: much + said.when_reads.length, isBare }] : []))
    })
    const most = Math.max(0, ...fits.map(({ much }) => much))
    const best = fits.filter(({ much, isBare }) => much === most && (much > 0 || isBare || alone !== undefined))
    if (best.length !== 1) throw new Error(`${pkg.manifest.name}, ${agent.id}: ${best.length} answers fit: ${best.map(({ id }) => id).join(', ')}. It reads: ${read.slice(0, 300)}`)
    const { asks = [], when_reads: _, ...answer } = best[0]!.said
    return answers.length < asks.length ? asks[answers.length]! : { says: answer as JsonObject }
  }
}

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
  const read = readPackage(await filesOfReady(id))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  // (Questions for a model that judges say nothing here: a made-up one would say yes to all of them)
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = sayingWhatAGoodModelSays(pkg, parse(readFileSync(join(import.meta.dirname, 'ready-says', `${id}.yaml`), 'utf8')) as Says)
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
