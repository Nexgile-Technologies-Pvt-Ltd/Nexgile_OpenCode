/** Tries and tests of a draft in the Runtime "Scenarios" (prepare.ts), looked at until they are over or wait for a person. */
import type { TryResult, TrySaid, TryStep } from '../../packages/agent-spec/src/studio-link/index.ts'
import { owner, type Person } from './people.ts'
import { must, short } from './scenario.ts'
import { at, project, studio, type TextFile } from './studio.ts'

export const RUNTIME = 'Scenarios'
/** The roles of the models of DeepSeek: in the area `try-out` they stand beside the scripted model, in `guarded` they are all there is. */
export const needsModel = () => (process.env.DEEPSEEK_API_KEY ? null : 'it needs a real model: DEEPSEEK_API_KEY')

let runtime: Promise<string> | undefined
const runtimeId = () => (runtime ??= (async () => {
  const { runtimes } = await (await owner()).take<{ runtimes: Array<{ id: string; name: string }> }>(`${await studio()}/runtimes`)
  const found = runtimes.find(({ name }) => name === RUNTIME)
  must(found, `no Runtime "${RUNTIME}" is connected: run infra/studio-scenarios/prepare.ts`)
  return found.id
})())

export interface Seen {
  id: string
  projectId: string
  state: string
  steps: Map<string, TryStep>
  result: TryResult | null
  failure: { reason: string; message: string | null } | null
}
interface Look { try: { state: string }; steps: Array<{ step: TryStep }>; at: number; more: boolean; result: TryResult | null; failure: Seen['failure'] }

export interface NewTry { area: string; start: { kind: 'workflow' | 'agent'; id: string }; models?: Array<string | null>; input?: unknown; version?: number; from?: unknown }
export async function begin(projectId: string, { version = 1, models = [null], ...body }: NewTry): Promise<string[]> {
  const { tries } = await (await owner()).take<{ tries: Array<{ id: string }> }>(await at(projectId, '/tries'), { method: 'POST', body: { runtimeId: await runtimeId(), version, models, ...body } })
  return tries.map(({ id }) => id)
}

/** Looks until `enough` says so, or the try is over. */
export async function follow(projectId: string, id: string, enough: (seen: Seen) => boolean = () => false, limitMs = 200_000): Promise<Seen> {
  const seen: Seen = { id, projectId, state: '', steps: new Map(), result: null, failure: null }
  const by = await owner()
  for (let after = 0, end = Date.now() + limitMs; ;) {
    const look = await by.take<Look>(await at(projectId, `/tries/${id}?after=${after}`))
    for (const { step } of look.steps) seen.steps.set(step.key, step)
    Object.assign(seen, { state: look.try.state, result: look.result, failure: look.failure })
    after = look.at
    if (look.more) continue
    if (look.result || look.failure || enough(seen)) return seen
    must(Date.now() < end, `the try was not over after ${limitMs / 1000} seconds: ${short(JSON.stringify([...seen.steps.values()].map(({ key, state }) => [key, state])))}`)
    await Bun.sleep(400)
  }
}
export const say = async (seen: Seen, what: TrySaid) => (await owner()).take(await at(seen.projectId, `/tries/${seen.id}/say`), { method: 'POST', body: { what } })

/** One try of a new project, from its start to its end. */
export async function tryIt(files: TextFile[], what: NewTry, enough?: (seen: Seen) => boolean): Promise<Seen> {
  const { id } = await project(files)
  const [first] = await begin(id, what)
  return follow(id, first!, enough)
}

export interface Report {
  result: string
  models: Array<{ role: string; name: string }>
  rules: Array<{ rule: string; outcome: string; message: string; cases: string[] }>
  counts: { cases: number; runs: number }
  notPassed: Array<{ id: string; passed: number; runs: number; why: string | null }>
}
/** Runs the tests of a version in an area of the Runtime, as the page "Releases" does it, and answers with their report. */
export async function testProject(id: string, version: number, area: string, { by = owner(), limitMs = 270_000 }: { by?: Promise<Person>; limitMs?: number } = {}): Promise<Report> {
  const who = await by
  await who.take(await at(id, '/test-runs'), { method: 'POST', body: { version, runtimeId: await runtimeId(), area } })
  for (const end = Date.now() + limitMs; ;) {
    const page = await who.take<{ report: Report | null; tests: { last: { state: string; message: string | null } | null } }>(await at(id, '/release'))
    if (page.report) return page.report
    const { state = '', message = '' } = page.tests.last ?? {}
    must(state !== 'failed' && state !== 'stopped', `the tests gave no report: ${message}`)
    must(Date.now() < end, `the tests were not over after ${limitMs / 1000} seconds`)
    await Bun.sleep(1_000)
  }
}
export const runTests = async (files: TextFile[], area: string, limitMs?: number): Promise<Report> => testProject((await project(files)).id, 1, area, limitMs === undefined ? {} : { limitMs })

export const valueOf = (value: TryStep['input']): any => (value && 'value' in value ? value.value : value)
/** What the tools of a try gave, from those whose id fits: a read of an agent stands inside its step. */
export const toolsOf = (seen: Seen, which: RegExp): Array<{ id: string; input: any; output: any }> =>
  [...seen.steps.values()].flatMap(({ tools }) => tools).filter(({ id }) => which.test(id)).map(({ id, input, output }) => ({ id, input: valueOf(input), output: valueOf(output) }))
export const outputOf = (seen: Seen): any => valueOf(seen.result?.output ?? null)
/** How it ended, in one line. */
export const ending = ({ state, result, failure }: Seen): string => short(JSON.stringify({ state, end: result?.state, problem: result?.problem, output: result?.output, failure }), 400)
