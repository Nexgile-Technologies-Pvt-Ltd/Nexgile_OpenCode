/**
 * The tests of a package whose agent works in Git repositories (TOL-5), with the whole program: the server stands in the test itself, a workbench gets its
 * copy through the port of the service, and what is pushed goes back into the test. Nobody outside is asked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import { hasOwnBenches, type OwnBenches, ownBenches } from '@nexgile/agent-runtime/box/testing'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { repairer } from '../../../../../infra/dev/made-up-repairer.ts'
import { filesOfPackage } from '../../__tests__/repair-desk.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { ScriptAnswer, ToolCall } from './scripted-model.ts'

const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 10, waiting: 0, startMs: 1, trials: [], triedAt: null }
const PASSED = ['passed', null, []]
const KEY = 'a-key-between-the-program-and-the-boxes'
const FEATURES = (text: string): string => text.replace(/^( +)connections:$/m, `$1features: [chat, files, sealed_box, web, workbench, connections]
$&
$1  computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { npm: { address: "https://npm.example.test" } } } }`)

/** The old price stands in the text beside the code, too. */
const README = ['          package.json: |\n', '          README.md: "A lamp for 100.00 net costs 190.00.\\n"\n          package.json: |\n'] as const

describe.skipIf(!hasOwnBenches)('the tests of a package with repositories on a workbench', () => {
  let world: BenchWorld
  let own: OwnBenches
  let service: ReturnType<typeof serveBoxes>
  let bench: ProgramBench
  const reached: string[] = []
  beforeAll(async () => {
    world = await startBenchWorld()
    own = ownBenches({ fetch: async (url) => (reached.push(url), new Response('nothing', { status: 404 })), sites: { resolve: async (host) => (reached.push(host), ['203.0.113.7']) } })
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only workbenches are here.' }) as const, stop: async () => {} }
    service = serveBoxes({ keeper: boxes, benches: { boxes, keeper: own.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    Object.assign(world.installation.env, { BOXES_KEY: KEY })
    bench = world.bench({}, world.settings((text) => `${FEATURES(text)}boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`))
  }, 60_000)
  afterAll(async () => {
    await bench?.close()
    await world?.stop()
    await service?.stop()
    await own?.stop()
  }, 60_000)
  /** What the agent has heard from its tools, the last talk alone. */
  let heard: string[] = []
  beforeEach(() => {
    reached.length = 0
    plays()
  })
  /** The repairer of the local stack, with something else at one place. */
  const plays = (instead: Record<number, ScriptAnswer> = {}): void => {
    world.model.script = ({ system, answers }) => {
      heard = answers
      const next = instead[answers.length] ?? repairer({ told: system, answers })
      return typeof next === 'string' ? { says: JSON.parse(next) } : (next as ToolCall)
    }
  }

  const packageWith = (tests: Record<string, string> = {}, ...changes: Array<readonly [from: string, to: string]>): AgentPackage => {
    const files = filesOfPackage('small-repair', README, ...changes)
    const start = /^start:\n[^]*?(?=^answers:)/m.exec(new TextDecoder().decode(files.get('tests/one-line.yaml')))![0]
    const more = Object.entries(tests).map(([id, text]): [string, Uint8Array] => [`tests/${id}.yaml`, new TextEncoder().encode(`id: ${id}\ntitle: ${id}\nworkflow: repair-issue\nat: 2027-02-01T09:00:00Z\ninput: { repository: acme/shop, issue: "214" }\n${text.replace('START', start)}`)])
    const read = readPackage(new Map([...files, ...more]))
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const { model } = read.package
    return Object.keys(tests).length === 0 ? model : { ...model, tests: Object.fromEntries(Object.keys(tests).map((id) => [id, model.tests[id]!])) }
  }
  const saysOf = ({ results }: TestReport) => Object.fromEntries(results.map(({ test: id, result, problem, failures }) => [id, [result, problem ? `${problem.code}: ${problem.message}` : null, failures.map(({ message }) => message)]]))

  test('the example passes: a copy, a repair, a pull request, a red check, a second repair and a green one, and nobody outside is asked', async () => {
    const report = await runTests(bench, packageWith())
    expect(saysOf(report)).toEqual({ 'one-line': PASSED })
    expect(heard.at(-1)).toContain('green')
    expect(reached).toEqual([])
    expect(own.count()).toBe(0)
  }, 120_000)

  /** One test with this end, in which the agent does something else at one place, and what it has heard. */
  const one = async (text: string, instead: Record<number, ScriptAnswer> = {}, ...changes: Array<readonly [string, string]>): Promise<{ says: unknown[]; heard: string[] }> => {
    plays(instead)
    const says = saysOf(await runTests(bench, packageWith({ 'the-one': `START${text}` }, ...changes)))['the-one']!
    return { says, heard }
  }
  const YES = 'answers: [{ step: repair, by: role:shop-team, answer: "yes", after: 20m }]\n'
  const OPENED = 'actions: [{ action: open-pull-request, times: 1 }, { action: push-repair, times: 1 }]'
  const THERE = (is: string): string => `systems: [{ read: get-branch, with: { repository: acme/shop, branch: agent/issue-214 }, expect: ${is} }]`

  test('a person says no in the test: the agent hears why, and nothing stands on the server', async () => {
    const { says, heard: said } = await one(`answers: [{ step: repair, by: role:shop-team, answer: "no", reason: Not this week }]\nexpect: { result: ready, output: ["not \${output.is_repaired}"], ${THERE('"not ${output.is_there}"')} }\n`)
    expect(says).toEqual(PASSED)
    expect(said.at(-1)).toContain('Not this week')
  }, 120_000)

  test('checks that never come to an end cost the time of the test and no real one, and the agent hears that nobody has answered', async () => {
    const began = Date.now()
    const { says, heard: said } = await one(`${YES}expect: { result: ready, output: ["not \${output.is_repaired}"], actions: [{ action: open-pull-request, times: 1 }] }\n`, {}, ['{ name: tests, red_first: 1,', '{ name: tests, never_answers: true, red_first: 1,'])
    expect(says).toEqual(PASSED)
    expect(said.at(-1)).toContain('The checks have not come to an end within the time that this work gives them.')
    expect(Date.now() - began).toBeLessThan(60_000)
  }, 120_000)

  test('the rules hold in a test as well: no push from the shell, no file that is off limits, no key', async () => {
    const shell = (command: string): ScriptAnswer => ({ tool: 'run', input: { command, folder: 'shop' } })
    const { says, heard: said } = await one(`expect: { result: ready, output: ["not \${output.is_repaired}"], ${THERE('"not ${output.is_there}"')} }\n`, {
      1: shell('git push origin HEAD:main 2>&1; git push origin HEAD 2>&1; true'),
      2: shell('mkdir -p .github/workflows && echo "on: push" > .github/workflows/x.yml && echo right > note.txt'),
      5: { says: { is_repaired: false, note: 'It was refused.' } },
    })
    expect(says).toEqual(PASSED)
    expect(said[1]!.match(/Nothing is pushed from the shell/g)?.length).toBe(2)
    expect(said[4]).toContain('.github/workflows/x.yml')
    expect(reached).toEqual([])
  }, 120_000)

  test('without the right words for the server, the test fails and says which action nobody has named', async () => {
    const { says } = await one(`${YES}expect: { result: ready, ${OPENED.replace(', { action: push-repair, times: 1 }', '')} }\n`)
    expect(says).toEqual(['failed', null, ['push-repair was done, and the test does not name it']])
  }, 120_000)
})
