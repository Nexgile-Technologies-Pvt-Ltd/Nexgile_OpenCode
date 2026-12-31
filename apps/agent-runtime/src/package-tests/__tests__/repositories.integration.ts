/**
 * Repositories in the tests of a package (TOL-5), with the whole program and its real connector: the servers stand in the test itself, and nobody
 * is asked outside. What a workbench does with them is in `workbench-repositories.integration.ts`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const LOOK = `id: look
title: Look at an issue and at a branch
time_zone: Europe/Berlin
case: { key: "\${input.issue}", keep: 90d }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties: { repository: { type: string }, issue: { type: string }, branch: { type: string } }
  required: [repository, issue, branch]
deadline: 7d
steps:
  - { id: issue, title: Read the issue, kind: read, read: get-issue, with: { repository: "\${input.repository}", issue: "\${input.issue}" } }
  - { id: branch, title: See the branch, kind: read, read: get-branch, with: { repository: "\${input.repository}", branch: "\${input.branch}" } }
  - { id: seen, title: Seen, kind: end, result: done }
output:
  title: "\${steps.issue.output.title}"
  is_there: "\${steps.branch.output.is_there}"
`

let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({}, world.settings())
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

const SHOP = '{ name: acme/shop, files: { README.md: "# Shop" }, issues: [{ number: "214", title: The price of a lamp }] }'
/** Only what reads: nothing of it needs a workbench. */
const packageWith = (tests: Record<string, string>): AgentPackage => {
  const kept = [...exampleFiles('small-repair')].filter(([name]) => /^(agent-package|connections|ontology\/reads\/get-(issue|branch)|ontology\/objects\/repair)/.test(name))
  const written = {
    'workflows/look.yaml': LOOK,
    'policies/look.cedar': 'permit (principal == Workflow::"look", action in [Action::"get-issue", Action::"get-branch"], resource);\n',
    ...Object.fromEntries(Object.entries(tests).map(([id, text]) => [`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\nworkflow: look\nat: 2027-02-01T09:00:00Z\n${text}`])),
  }
  const read = readPackage(new Map([...kept, ...Object.entries(written).map(([name, text]): [string, Uint8Array] => [name, new TextEncoder().encode(text)])]))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => Object.fromEntries(results.map(({ test: id, result, problem, failures }) => [id, [result, problem ? `${problem.code}: ${problem.message}` : null, ...failures.map(({ message }) => message)]]))

test('a run reads an issue and a branch of the repositories that its test names, by a number and by the address of a page', async () => {
  const start = `start: { code: { repositories: [${SHOP}] } }\n`
  const input = (more = '') => `input: { repository: acme/shop, issue: "214", branch: main${more} }\n`
  const report = saysOf(await runTests(bench, packageWith({
    'number': `${start}${input()}expect: { result: done, output: ["\${output.title} == \\"The price of a lamp\\"", "\${output.is_there}"] }\n`,
    'address': `${start}input: { repository: acme/shop, issue: "https://git.example.test/acme/shop/issues/214", branch: agent/lamp }\nexpect: { result: done, output: ["\${output.title} == \\"The price of a lamp\\"", "not \${output.is_there}"] }\n`,
    'slow': `${start}${input()}faults: [{ connection: code, fault: slow, times: 1, delay: 1s }]\nexpect: { result: done }\n`,
    'down': `${start}${input()}faults: [{ connection: code, fault: error_500, times: 1 }]\nexpect: { result: done }\n`,
    'other': `${start}input: { repository: acme/prices, issue: "1", branch: main }\nexpect: { result: done }\n`,
    'nothing': `${input()}expect: { result: done }\n`,
    'twice': `start: { code: { repositories: [${SHOP}, ${SHOP.replace('acme/shop', 'Acme/Shop')}] } }\n${input()}expect: { result: done }\n`,
    'odd-fault': `${start}${input()}faults: [{ connection: code, fault: twice, times: 1 }]\nexpect: { result: done }\n`,
  })))
  const failed = (why: string) => ['failed', null, `The run reached no "end" step (it is "failed"), and the test expects "done": ${why}`]
  expect(report).toEqual({
    number: ['passed', null], address: ['passed', null], slow: ['passed', null],
    down: failed('The system "code" answered with a failure of its own.'),
    other: failed('Agents do not work in the repository "acme/prices". The settings of the connection allow "acme/shop" on GitHub.'),
    nothing: failed('This test names no repository. Write some below "start", under "code".'),
    twice: ['could_not_run', 'bad_test: The test names the repository "Acme/Shop" twice below "code".'],
    'odd-fault': ['could_not_run', 'bad_fault: The test orders "twice" of "code". For a Git server it is one of slow, error_500, limit_429, wrong_shape, lost_answer.'],
  })
}, 90_000)
