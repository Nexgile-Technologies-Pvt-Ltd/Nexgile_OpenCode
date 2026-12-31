/**
 * The tests out of a set of cases (EVA-6): the cases of ready projects run with the program itself and a made-up model that answers what a good one does, all of a project become tests in one go, and
 * each of them ends as its case did, with nothing of the real one in it. Of four projects the first four cases; `NEXGILE_ALL_CASES=1` takes every case of every project, which are over 300.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { buildCase, type CaseOfSet, madeUp, makeUpTogether, PackageTexts, replacerOf, strictFinder, testFile } from '@nexgile/agent-runtime/case-tests'
import { processMeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady, OWN_READY_IDS, type ReadyId } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { withDesk } from './desk-connection.ts'
import { sayingWhatAGoodModelSays, saysOf } from './ready-says.ts'
import { AS_IT_WAS, type Heard, readsTheSame, realCase } from './real-cases.ts'
import type { Asked } from './scripted-model.ts'

const isEach = process.env.NEXGILE_ALL_CASES === '1'
/** The conversations of the help desk make no test: a test begins with a workflow. What lay in a repository is in no case. */
const PROJECTS: ReadyId[] = isEach ? OWN_READY_IDS.filter((id) => !['help-desk', 'repair-mistake'].includes(id)) : ['offer', 'leave-request', 'it-tickets', 'goods-back']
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

test.each(PROJECTS)('%s: its cases become tests in one go, and each test ends as its case did', async (id) => {
  const read = readPackage(await filesOfReady(id))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  const { model } = read.package
  const pkg: AgentPackage = { ...model, tests: Object.fromEntries(Object.entries(model.tests).map(([test, { expect: { judge: _, ...rest }, ...one }]) => [test, { ...one, expect: rest }])) }
  const script = sayingWhatAGoodModelSays(pkg, saysOf(id))
  const all = Object.values(pkg.tests).filter(({ workflow }) => workflow !== undefined)
  const texts = new PackageTexts(pkg)
  const cases: Array<{ id: string; ofSet: CaseOfSet; heard: Heard[] }> = []
  for (const one of isEach ? all : all.slice(0, 4)) {
    const heard: Heard[] = []
    world.model.script = async (asked: Asked) => {
      const said = await script(asked)
      heard.push({ system: asked.system, input: asked.input, at: asked.answers.length, said })
      return said
    }
    const { seen, result } = await realCase(bench, pkg, one)
    expect([one.id, result.result]).toEqual([one.id, 'passed'])
    const built = buildCase(pkg, seen, { rolesOfStarter: one.person?.roles ?? [] })
    if ('problem' in built) throw new Error(`${one.id}: ${built.problem}`)
    cases.push({ id: one.id, ofSet: { pkg, texts, seen, built, find, people: [] }, heard })
  }

  const made = await makeUpTogether(cases.map(({ ofSet }) => ofSet))
  const others: object[] = []
  for (const [at, { id: name, heard }] of cases.entries()) {
    const one = made[at]!
    const file = testFile(`from-case-${at}`, 'From a real case', one, AS_IT_WAS)
    if (!file.ok) throw new Error(`${name}: ${file.problem}`)
    const replacer = replacerOf(pkg, one.state, find)
    const inMadeUp = async <T,>(value: T): Promise<T> => madeUp(await replacer.replace(value as Json), replacer.state.pieces) as T
    world.model.script = readsTheSame(await Promise.all(heard.map(async (each) => ({ ...each, input: await inMadeUp(each.input), said: await inMadeUp(each.said) }))))
    const again = (await runTests(bench, { ...pkg, tests: { [file.test.id]: file.test } })).results[0]!
    if (again.result !== 'passed') others.push({ case: name, problem: again.problem, failures: again.failures.map(({ message }) => message), file: file.text })
  }
  console.log(`${id}: ${cases.length} cases, ${cases.length - others.length} tests that end as their case did`)
  expect(others).toEqual([])
}, isEach ? 1_800_000 : 120_000)
