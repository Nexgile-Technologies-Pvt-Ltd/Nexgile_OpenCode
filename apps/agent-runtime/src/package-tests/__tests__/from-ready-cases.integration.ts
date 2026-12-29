/**
 * A test out of a case of each ready project (LIB, QUA-3): the project works with the program itself and a made-up model that answers what a good one does, somebody makes a test of the case, and
 * it passes with nothing of the real one in it. The same as a try in Studio, whose page makes a test too (STU-10). Of each project its first case and the first try in which nobody answers;
 * `NEXGILE_ALL_CASES=1` takes every one as both, which are over 300 and need most of an hour.
 */
import { isDeepStrictEqual } from 'node:util'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { madeUp, replacerOf, strictFinder } from '@nexgile/agent-runtime/case-tests'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { filesOfReady, OWN_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { withDesk } from './desk-connection.ts'
import { sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'
import { AS_IT_WAS, madeTest, realCase } from './real-cases.ts'
import { realTry, testOfTry } from './real-tries.ts'
import type { Asked, Script, ScriptAnswer } from './scripted-model.ts'

const isEach = process.env.NEXGILE_ALL_CASES === '1'
const meanings = processMeaningFinder()
const find = strictFinder({ own: [], readable: [] }, meanings)
let world: BenchWorld
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  world.installation.env.DESK_PASSWORD = DEV_SERVICELY.users['svc.agents'].password
  bench = world.bench({ rooms: 60 }, world.settings(withDesk(world)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), meanings.close()])
}, 60_000)

const says = ({ result, problem, failures, notes }: TestResult) => ({ result, problem, failures: failures.map(({ check, message }) => `${check}: ${message}`), notes })

interface Heard { system: string; input: JsonObject; at: number; said: ScriptAnswer }
/** The model reads the made-up letter as it has read the real one, so its answers are the same with made-up data in them. */
function readsTheSame(heard: Heard[]): Script {
  const open = [...heard]
  return ({ system, input, answers }) => {
    const fits = open.filter((one) => one.system === system && one.at === answers.length)
    const best = fits.find((one) => isDeepStrictEqual(one.input, input)) ?? fits[0]
    if (!best) throw new Error(`Nobody has asked this in the real case: ${JSON.stringify(input).slice(0, 300)}`)
    if (fits.length > 1) open.splice(open.indexOf(best), 1)
    return best.said
  }
}

// the conversations of the help desk make no test: a test begins with a workflow
test.each(OWN_READY_IDS.filter((id) => id !== 'help-desk'))('%s: a case of it and a try of it become tests that pass', async (id) => {
  const read = readPackage(await filesOfReady(id))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = sayingWhatAGoodModelSays(pkg, saysOf(id))
  const cases = Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined)
  const tries = isEach ? cases : [cases.find(({ answers = [] }) => answers.some(({ answer }) => answer === 'none')) ?? cases[0]!]
  const bad: object[] = []
  for (const one of isEach ? cases : cases.slice(0, 1)) {
    const heard: Heard[] = []
    world.model.script = async (asked: Asked) => {
      const said = await script(asked)
      heard.push({ system: asked.system, input: asked.input, at: asked.answers.length, said })
      return said
    }
    const { seen, result } = await realCase(bench, pkg, one)
    const { made, file } = await madeTest(pkg, seen, meanings, AS_IT_WAS, one.person?.roles)
    const replacer = replacerOf(pkg, made.state, find)
    const inMadeUp = async <T,>(value: T): Promise<T> => madeUp(await replacer.replace(value as Json), replacer.state.pieces) as T
    world.model.script = readsTheSame(await Promise.all(heard.map(async (each) => ({ ...each, input: await inMadeUp(each.input), said: await inMadeUp(each.said) }))))
    const again = (await runTests(bench, { ...pkg, tests: { [file.test.id]: file.test } })).results[0]!
    if (result.result !== 'passed' || again.result !== 'passed') bad.push({ case: one.id, real: says(result), made: says(again), file: file.text })
  }
  world.model.script = script
  for (const one of tries) {
    const tried = await realTry(bench, { ...read.package, model: pkg }, one)
    const { test: ofTry, text } = testOfTry({ ...read.package, model: pkg }, tried.seen, one)
    const after = (await runTests(bench, { ...pkg, tests: { [ofTry.id]: ofTry } })).results[0]!
    if (tried.result.result !== 'passed' || after.result !== 'passed') bad.push({ case: one.id, try: says(tried.result), made: says(after), file: text })
  }
  expect(bad).toEqual([])
}, isEach ? 1_800_000 : 120_000)
