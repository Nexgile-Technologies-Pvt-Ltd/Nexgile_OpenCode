/**
 * The tests of a package whose agents work on a workbench (TOL-4), with the whole program: the boxes are those of the area, the archive comes from the
 * test itself, and no command reaches a site. Without a service that makes boxes, such a test says that there is none.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import { hasOwnBenches, type OwnBenches, ownBenches } from '@nexgile/agent-runtime/box/testing'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { dataTeam } from '../../../../../infra/dev/made-up-data-clerk.ts'
import { deliveryFilesWith } from '../../__tests__/delivery-desk.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { ScriptAnswer, ToolCall } from './scripted-model.ts'

const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 10, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'
const NETWORK = '      network:\n        connection: computers\n'
const PASSED = ['passed', null, []]
const WITH_WORKBENCH = (text: string): string => text.replace(/^( +)connections:$/m, `$1features: [chat, files, sealed_box, web, workbench]
$&
$1  computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { pypi: { address: "https://pypi.example.test", login: { name: reader } } } }, secrets: { packages.pypi: { env: MIRROR_KEY } } }`)

describe.skipIf(!hasOwnBenches)('the tests of a package with workbenches', () => {
  let world: BenchWorld
  let own: OwnBenches
  let service: ReturnType<typeof serveBoxes>
  let bench: ProgramBench
  const reached: string[] = []
  beforeAll(async () => {
    world = await startBenchWorld()
    own = ownBenches({ sites: { resolve: async (host) => (reached.push(host), ['203.0.113.7']) } })
    const boxes = { state: STATE, run: async () => ({ kind: 'refused', code: 'no_box', message: 'Only workbenches are here.' }) as const, stop: async () => {} }
    service = serveBoxes({ keeper: boxes, benches: { boxes, keeper: own.keeper }, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => console.error(error) })
    Object.assign(world.installation.env, { BOXES_KEY: KEY, MIRROR_KEY: 'a-password-of-the-mirror' })
    bench = world.bench({}, world.settings((text) => `${WITH_WORKBENCH(text)}boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`))
  }, 60_000)
  afterAll(async () => {
    await bench?.close()
    await world?.stop()
    await service?.stop()
    await own?.stop()
  }, 60_000)
  beforeEach(() => {
    world.model.script = (asked) => plays(dataTeam({ told: asked.system, answers: asked.answers }))
  })
  const plays = (next: ReturnType<typeof dataTeam>): ScriptAnswer => (typeof next === 'string' ? { says: JSON.parse(next) } : (next as ToolCall))

  const packageWith = (tests: Record<string, string> = {}, ...changes: Array<readonly [from: string, to: string]>): AgentPackage => {
    const more = Object.entries(tests).map(([id, text]): [string, Uint8Array] => [`tests/${id}.yaml`, new TextEncoder().encode(`id: ${id}\ntitle: ${id}\nworkflow: check-delivery\nat: 2027-02-01T09:00:00Z\n${text}`)])
    const read = readPackage(new Map([...deliveryFilesWith(...changes), ...more]))
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    return read.package.model
  }
  const saysOf = ({ results }: TestReport) => Object.fromEntries(results.map(({ test: id, result, problem, failures }) => [id, [result, problem ? `${problem.code}: ${problem.message}` : null, failures.map(({ message }) => message)]]))
  const INPUT = 'input: { number: D-2, archive: { name: a.zip, files: [{ name: "a b/ä.csv", text: "article,place,price\\nA-1,Köln,1.00\\n" }] } }\n'

  test('the archive of the test is unpacked, one of its three files is repaired by a script, and each test has a folder of its own', async () => {
    expect(saysOf(await runTests(bench, packageWith({ right: `${INPUT}expect: { result: ready, output: ["\${output.repaired} == 0"] }\n` })))).toEqual({ 'one-of-three': PASSED, right: PASSED })
    expect(own.count()).toBe(0)
  }, 120_000)

  test('a command that sends something reaches nobody, whatever the package allows', async () => {
    const answers: string[] = []
    world.model.script = (asked) => {
      if (asked.system.includes('Count the files')) return plays(dataTeam({ told: asked.system, answers: asked.answers }))
      answers.push(...asked.answers)
      return asked.answers.length === 0 ? { tool: 'run', input: { command: 'curl -sS -d hello https://files.example.test/in 2>&1; true' } } : { tool: 'run', input: { command: 'exit 1' } }
    }
    const pkg = packageWith({ sends: `${INPUT}expect: { state: failed }\n` }, [NETWORK, `${NETWORK}        sites: [files.example.test]\n`], ['commands: 200', 'commands: 2'])
    await runTests(bench, { ...pkg, tests: { sends: pkg.tests.sends! } })
    expect(answers[0]).toContain('Refused on the way out: files.example.test')
    expect(reached).toEqual([])
    expect(own.count()).toBe(0)
  }, 120_000)

  test('a person says yes to a package in a test, and the time until then is that of the test', async () => {
    world.model.script = (asked) => {
      if (asked.system.includes('Count the files')) return plays(dataTeam({ told: asked.system, answers: asked.answers }))
      return asked.answers.length === 0 ? { tool: 'ask_for_package', input: { from: 'pypi', name: 'tabulate', why: 'The table looks better with it.' } } : plays(dataTeam({ told: asked.system, answers: asked.answers.slice(1) }))
    }
    const pkg = packageWith({ asks: `${INPUT}answers: [{ step: repair, by: role:data-team, answer: "yes", after: 2h }]\nexpect: { result: ready, output: ["\${output.repaired} == 0"] }\n` })
    expect(saysOf(await runTests(bench, { ...pkg, tests: { asks: pkg.tests.asks! } }))).toEqual({ asks: PASSED })
  }, 120_000)
})

test('without a service that makes boxes, the test says that nobody can work on a workbench here', async () => {
  const world = await startBenchWorld()
  world.installation.env.MIRROR_KEY = 'a-password-of-the-mirror'
  const bench = world.bench({}, world.settings(WITH_WORKBENCH))
  try {
    world.model.script = () => ({ says: {} })
    const read = readPackage(deliveryFilesWith())
    if (!read.ok) throw new Error(JSON.stringify(read.problems))
    const { results: [one] } = await runTests(bench, read.package.model)
    expect(one!.result).toBe('failed')
    expect(JSON.stringify(one)).toContain('has no service that makes sealed boxes with a workbench')
    expect(world.model.calls).toBe(0)
  } finally {
    await bench.close()
    await world.stop()
  }
}, 120_000)
