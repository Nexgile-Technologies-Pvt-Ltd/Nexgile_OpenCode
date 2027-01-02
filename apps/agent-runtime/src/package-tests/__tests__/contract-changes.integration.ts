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

test('a file that the bank still writes when the workflow looks: the case waits for it, and the archive gets the whole one', async () => {
  const files = exampleFiles('contract-changes')
  const path = 'ontology/reads/contract-of-ticket.yaml'
  const read = new TextDecoder().decode(files.get(path))
  files.set(path, new TextEncoder().encode(read.replace(/connection: tickets\ncall: .*\n/, 'connection: archive\ncall: { fetch: "in/${input.name}" }\n')))
  const text = '%PDF-1.7\nPayments of the fourth of January.\n%%EOF\n'
  files.set('tests/still-written.yaml', new TextEncoder().encode(`id: still-written
title: The bank still writes the file
workflow: archive-contract
person: { account: lea.legal, roles: [role:legal-desk] }
at: 2027-01-04T08:00:00+01:00
start:
  tickets:
    incident: [{ number: INC0010012, short_description: Payments, caller_id: mia.member }]
  archive:
    files: [{ folder: in, name: payments.pdf, text: ${JSON.stringify(text)}, whole_from: 2027-01-04T08:20:00+01:00 }]
input: { ticket: INC0010012, supplier: Bank, name: payments.pdf }
expect:
  result: archived
  actions: [{ action: hand-to-archive, times: 1, with: { supplier: Bank } }]
  systems:
    - read: look-in-archive
      with: { name: Bank }
      expect: len(\${output}) == 1 and len(where(\${output}, "size", "==", ${text.length})) == 1
`))
  const changed = readPackage(files)
  if (!changed.ok) throw new Error(JSON.stringify(changed.problems))
  const { results } = await runTests(bench, { ...changed.package.model, tests: { 'still-written': changed.package.model.tests['still-written']! } })
  expect(results.map(({ result, problem, failures }) => [result, problem?.message ?? null, failures.map(({ message }) => message)])).toEqual([['passed', null, []]])
}, 90_000)
