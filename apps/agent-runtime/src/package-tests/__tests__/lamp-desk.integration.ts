/**
 * The tests of the two agents of company G (docs/agents/acceptance.md, #2211): one for people without an account, that hands over to a workflow, and one for the desk, that works with a
 * workbook of the area and with a document of the person. A visitor has no account at any system, also where everybody at the desk has one.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import { type LampShop, openLampShop, playLampShop } from '../../../../../infra/acceptance/lamp-shop.ts'
import { startStackFakeLlm } from '../../../../../infra/dev/fake-llm.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const FOLDER = join(import.meta.dir, '../../../../../infra/acceptance/lamp-shop')
const readDesk = () => {
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

let world: BenchWorld
let shop: LampShop
let model: Awaited<ReturnType<typeof startStackFakeLlm>>
let bench: ProgramBench
beforeAll(async () => {
  ;[world, model] = await Promise.all([startBenchWorld(), startStackFakeLlm({ port: 0, play: playLampShop })])
  shop = await openLampShop(world.installation.folder)
  Object.assign(world.installation.env, shop.secrets)
  const area = `    features: [files, connections, chat, knowledge, public_agents]\n    connections: ${JSON.stringify(shop.forTries)}\n`
  const settings = world.settings((text) => text.replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, area).replace(world.model.url, `http://127.0.0.1:${model.port}/v1`).replace('network: { noProxy: [127.0.0.1] }', `network: ${JSON.stringify(shop.network)}`))
  bench = world.bench({}, settings)
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([shop?.close(), model?.close()])
  await world?.stop()
}, 60_000)

test('each of its tests passes', async () => {
  const pkg = readDesk()
  const report = await runTests(bench, pkg, {})
  expect(report.results.filter(({ result }) => result !== 'passed').map(({ test, result, problem, failures }) => [test, result, problem, failures.map(({ message }) => message)])).toEqual([])
  expect(report.results).toHaveLength(Object.keys(pkg.tests).length)
  expect(isGood(report)).toBeTrue()
}, 120_000)
