/**
 * The tests of the invoice desk of company E (docs/agents/acceptance.md, #2088): a scan, orders and bookings in a made-up SAP behind a ready connection, a
 * list in a database, an archive, a letter, and an answer of the supplier. What a test says about a system is read with the reads of the package, also
 * when the system stands behind a ready connection.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isGood, runTests } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import { INVOICES_SECRETS, type InvoiceDesk, openInvoiceDesk, playInvoiceReader } from '../../../../../infra/acceptance/invoices.ts'
import { startStackFakeLlm } from '../../../../../infra/dev/fake-llm.ts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const FOLDER = join(import.meta.dir, '../../../../../infra/acceptance/invoices-desk')
const readDesk = () => {
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(FOLDER)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(FOLDER, file)))])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

let world: BenchWorld
let warehouse: Awaited<ReturnType<typeof createTestDatabase>>
let desk: InvoiceDesk
let model: Awaited<ReturnType<typeof startStackFakeLlm>>
let bench: ProgramBench
beforeAll(async () => {
  ;[world, warehouse, model] = await Promise.all([startBenchWorld(), createTestDatabase({ migrate: false, report: false }), startStackFakeLlm({ port: 0, play: playInvoiceReader })])
  desk = await openInvoiceDesk(warehouse.url)
  Object.assign(world.installation.env, INVOICES_SECRETS)
  const { connections, content } = desk.area(world.systems.url)
  const area = `    features: [files, connections, flows]\n    content: ${JSON.stringify(content)}\n    connections: ${JSON.stringify(connections)}\n`
  const settings = world.settings((text) => text.replace(/ {4}connections:\n {6}ledgerly:\n(?: {8}.*\n)+/, area).replace(world.model.url, `http://127.0.0.1:${model.port}/v1`))
  bench = world.bench({}, settings)
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([desk?.close(), model?.close()])
  await Promise.all([warehouse?.drop(), world?.stop()])
}, 60_000)

test('each of its tests passes, and what they say about the finance system is read there', async () => {
  const pkg = readDesk()
  const report = await runTests(bench, pkg, {})
  expect(report.results.filter(({ result }) => result !== 'passed').map(({ test, result, problem, failures }) => [test, result, problem, failures.map(({ message }) => message)])).toEqual([])
  expect(report.results).toHaveLength(Object.keys(pkg.tests).length)
  expect(isGood(report)).toBeTrue()
}, 120_000)

test('a test that says a wrong sum of the finance system fails with the words of the package', async () => {
  const pkg = readDesk()
  const { 'it-fits': one } = pkg.tests
  const system = one!.expect.systems![0]!
  const wrong = { ...pkg, tests: { 'it-fits': { ...one!, expect: { ...one!.expect, systems: [{ ...system, expect: system.expect.replace('148.75', '148.76') }] } } } }
  const [result] = (await runTests(bench, wrong, {})).results
  expect([result!.result, result!.failures.map(({ message }) => message)]).toEqual(['failed', [expect.stringMatching(/^in-the-books: .*148\.76.* is not true/)]])
}, 60_000)
