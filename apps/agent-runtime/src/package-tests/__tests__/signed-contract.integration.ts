/**
 * The tests of the example package `signed-contract` (FIL-5): each has an archive of its own, which takes files as a form and as bare bytes, and
 * gives them back.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_FILELY, startFakeBusiness, type FakeBusiness, type FilelyState } from '../../../../../infra/dev/fake-business.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

let world: BenchWorld
let business: FakeBusiness
let bench: ProgramBench
let pkg: AgentPackage

beforeAll(async () => {
  ;[world, business] = await Promise.all([startBenchWorld(), startFakeBusiness({ port: 0 })])
  world.installation.env.ARCHIVE_KEY = DEV_FILELY.apiKeys.clerk
  const read = readPackage(exampleFiles('signed-contract'))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  pkg = read.package.model
  bench = world.bench({ rooms: 40 }, world.settings((text) => withFeatures('files')(text).replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, `    connections:
      archive:
        kind: http
        settings: { url: "${business.urls.filely}", sign_in: { header: X-Api-Key } }
        secret: { env: ARCHIVE_KEY }
        test: { worlds: "${business.url}/_dev/worlds", system: filely }
`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([world?.stop(), business?.stop()])
}, 60_000)

test('each test of the package passes, side by side, and nothing was put into the archive that everybody uses', async () => {
  const { results } = await runTests(bench, pkg)
  expect(results.map(({ test: id, result, problem, failures }) => [id, result, problem?.message ?? null, failures.map(({ message }) => message)])).toEqual(Object.keys(pkg.tests).toSorted().map((id) => [id, 'passed', null, []]))
  expect((business.state().filely as FilelyState).files).toEqual([])
})
