/**
 * The tests of the example package `contract-changes` (FIL-5): each has the files of its SharePoint and of its server for files in the test itself,
 * and a ServiceNow of its own.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_SERVICELY } from '../../../../../infra/dev/fake-business.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

let world: BenchWorld
let bench: ProgramBench
let pkg: AgentPackage

beforeAll(async () => {
  world = await startBenchWorld()
  world.installation.env.TICKETS_PASSWORD = DEV_SERVICELY.users['eddie.editor'].password
  world.model.script = () => ({ says: { changes: ['The contract runs for three years. Before, it was two.'] } })
  const read = readPackage(exampleFiles('contract-changes'))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  pkg = read.package.model
  bench = world.bench({ rooms: 20 }, world.settings((text) => text.replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    connections:
      tickets:
        kind: servicenow
        settings: { url: "${world.systems.urls.servicely}", sign_in: { basic: { user: eddie.editor } } }
        secret: { env: TICKETS_PASSWORD }
        test: { worlds: "${world.systems.url}/_dev/worlds", system: servicely, leaveOut: [tokens] }
`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

test('each test of the package passes, side by side, and none of its files goes anywhere', async () => {
  const { results } = await runTests(bench, pkg)
  expect(results.map(({ test: id, result, problem, failures }) => [id, result, problem?.message ?? null, failures.map(({ message }) => message)])).toEqual(Object.keys(pkg.tests).toSorted().map((id) => [id, 'passed', null, []]))
}, 90_000)
