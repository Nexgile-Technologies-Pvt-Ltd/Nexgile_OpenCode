/**
 * The ready project "Repair a small mistake" (TOL-5): each of its tests with the whole program, on workbenches of this machine and with Git servers that stand in
 * the tests. `ready.integration.ts` has the other projects, which need no workbench.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { serveBoxes } from '@nexgile/agent-runtime/box'
import { hasOwnBenches, type OwnBenches, ownBenches } from '@nexgile/agent-runtime/box/testing'
import type { BoxState } from '@nexgile/agent-runtime/contracts'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { readPackage } from '@nexgile/agent-spec/files'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { repairsMistakes } from './repairs-says.ts'

const STATE: BoxState = { way: 'gvisor', why: null, limits: { seconds: 60, memory: 1e9, processes: 64, disk: 1e8, output: 1e6, files: 50 }, atWork: 0, most: 10, waiting: 0, startMs: 1, trials: [], triedAt: null }
const KEY = 'a-key-between-the-program-and-the-boxes'
const FEATURES = (text: string): string => text.replace(/^( +)connections:$/m, `$1features: [sealed_box, web, workbench, connections]
$&
$1  computers: { kind: web, settings: { sites: [files.example.test], programs: true, packages: { npm: { address: "https://npm.example.test" } } } }`)

describe.skipIf(!hasOwnBenches)('the ready project "Repair a small mistake"', () => {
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
    bench = world.bench({ rooms: 6 }, world.settings((text) => `${FEATURES(text)}boxes: { address: "${service.url}", key: { env: BOXES_KEY } }\n`))
  }, 60_000)
  afterAll(async () => {
    await bench?.close()
    await world?.stop()
    await service?.stop()
    await own?.stop()
  }, 60_000)

  test('passes each of its tests, and nobody outside is asked', async () => {
    const read = readPackage(await filesOfReady('repair-mistake'))
    if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
    const { model: pkg } = read.package
    world.model.script = repairsMistakes
    const report = await runTests(bench, pkg, {})
    const bad = report.results.filter(({ result }) => result !== 'passed').map(({ test: id, result, problem, failures }) => ({ id, result, problem, failures: failures.map(({ check, message }) => `${check}: ${message}`) }))
    expect(bad).toEqual([])
    expect(report.results.length).toBe(Object.keys(pkg.tests).length)
    expect(isGood(report)).toBeTrue()
    expect(reached).toEqual([])
    expect(own.count()).toBe(0)
  }, 300_000)
})
