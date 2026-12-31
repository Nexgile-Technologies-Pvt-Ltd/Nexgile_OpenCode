/**
 * A test out of a case of each ready project (LIB, QUA-3): the project works with the program itself and a made-up model that answers what a good one does, somebody makes a test of the case, and
 * it passes with nothing of the real one in it. The same as a try in Studio, whose page makes a test too (STU-10). Of each project its first case and the first try in which nobody answers;
 * `NEXGILE_ALL_CASES=1` takes every one as both, which are over 300 and need most of an hour.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { madeUp, replacerOf, strictFinder } from '@nexgile/agent-runtime/case-tests'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { filesOfReady, OWN_READY_IDS } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type FakeApps, startFakeApps } from '../../../../../infra/dev/fake-apps.ts'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { COMMENT_KEYS, withComments } from './comment-connections.ts'
import { withDesk } from './desk-connection.ts'
import { sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'
import { AS_IT_WAS, type Heard, madeTest, readsTheSame, realCase } from './real-cases.ts'
import { realTry, testOfTry } from './real-tries.ts'
import type { Asked } from './scripted-model.ts'
import { PROJECT_KEYS, withProjects } from './project-connections.ts'
import { VISIT_KEYS, withVisits } from './visit-connections.ts'

const isEach = process.env.NEXGILE_ALL_CASES === '1'
const meanings = processMeaningFinder()
const find = strictFinder({ own: [], readable: [] }, meanings)
let world: BenchWorld
let bench: ProgramBench
let apps: FakeApps

beforeAll(async () => {
  ;[world, apps] = await Promise.all([startBenchWorld(), startFakeApps({ port: 0 })])
  Object.assign(world.installation.env, { DESK_PASSWORD: DEV_SERVICELY.users['svc.agents'].password, ...VISIT_KEYS, ...COMMENT_KEYS, ...PROJECT_KEYS })
  bench = world.bench({ rooms: 60 }, world.settings((text) => withProjects(apps)(withComments(apps)(withVisits(apps)(withDesk(world)(text))))))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), apps?.stop(), meanings.close()])
}, 60_000)

const says = ({ result, problem, failures, notes }: TestResult) => ({ result, problem, failures: failures.map(({ check, message }) => `${check}: ${message}`), notes })

// the conversations of the help desk make no test: a test begins with a workflow. What lay in a repository is in no case, so whoever makes a test of one writes the files
test.each(OWN_READY_IDS.filter((id) => !['help-desk', 'repair-mistake'].includes(id)))('%s: a case of it and a try of it become tests that pass', async (id) => {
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
