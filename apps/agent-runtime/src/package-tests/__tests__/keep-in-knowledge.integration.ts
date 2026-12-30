/**
 * Tests of a package whose steps put documents into a knowledge base (KNW-10). Each test has a base of its own: what a step brings is read there as by
 * hand, its owner says yes at once, and the next search of the same run finds it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const FIXTURE = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/closed-tickets')
const FILES = new Map([...new Bun.Glob('**/*').scanSync(FIXTURE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(FIXTURE, file), 'utf8')]))

let world: BenchWorld
let bench: ProgramBench | null = null
beforeAll(async () => void (world = await startBenchWorld()), 60_000)
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

/** The package of the format, with these tests in place of its own, or with other files. */
function packageWith(tests: Record<string, string> | null, files: Record<string, (text: string) => string> = {}): AgentPackage {
  const all = new Map([...FILES].filter(([file]) => tests === null || !file.startsWith('tests/')))
  for (const [id, text] of Object.entries(tests ?? {})) all.set(`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\nat: 2027-02-01T09:00:00Z\n${text}`)
  for (const [file, change] of Object.entries(files)) all.set(file, change(all.get(file) ?? ''))
  const read = readPackage(new Map([...all].map(([file, text]) => [file, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ message }) => message)])
const run = async (pkg: AgentPackage) => {
  const report = await runTests((bench = world.bench()), pkg)
  await bench.close()
  bench = null
  return saysOf(report)
}

describe('a package that keeps documents', () => {
  test('its tests pass as they stand in the package', async () => {
    expect(await run(packageWith(null))).toEqual([['names-stay-out', 'passed'], ['old-ones-go', 'passed'], ['the-next-one-finds-it', 'passed']])
  }, 90_000)

  test('a document that the test says with a key is one of this package: the step knows it, replaces it and takes it out. One without a key is somebody else\'s', async () => {
    const TICKET = 'input: { number: 7, product: Lamp, subject: It is dark, problem: The lamp does not shine in the evening., solution: Turn the lamp to the left. }'
    const start = (of: string) => `start:\n  solutions:\n    - { ${of} }\n`
    const old = 'title: Solution of ticket 7, text: The lamp does not shine. Take another lamp.'
    expect(await run(packageWith({
      'is-replaced': `workflow: close-ticket\n${start(`key: ticket-7, ${old}`)}${TICKET}\nexpect:\n  result: closed\n  output:\n    - "\${output.wasKnown}"\n    - 'not contains(join(pick(\${output.found}, "text"), " "), "Take another lamp")'\n    - 'contains(join(pick(\${output.found}, "text"), " "), "Turn the lamp to the left")'\n`,
      'goes-out': `workflow: tidy-up\n${start(`key: ticket-7, ${old}`)}input: { tickets: [7, 8] }\nexpect:\n  result: done\n  output: ['join(pick(where(\${output.tickets}, "wasThere", "==", true), "key"), " ") == "ticket-7"']\n`,
      // the document of the package that stands in the base when the test names none
      'of-the-package': `workflow: close-ticket\n${TICKET.replace('The lamp does not shine in the evening.', 'The printer is offline.')}\nexpect:\n  result: closed\n  output: ['contains(join(pick(\${output.found}, "title"), " "), "Solution of ticket 1007")']\n`,
    }))).toEqual([['goes-out', 'passed'], ['is-replaced', 'passed'], ['of-the-package', 'passed']])
  }, 90_000)

  test('what goes wrong in the step goes wrong in the test, with its sentence', async () => {
    const TICKET = (number: number, solution: string) => `workflow: close-ticket\ninput: { number: ${number}, product: Lamp, subject: It is dark, problem: It is dark., solution: ${solution} }\nexpect: { result: closed }\n`
    const says = await run(packageWith({ first: TICKET(1, 'Turn it.') }, { 'workflows/close-ticket.yaml': (text) => text.replaceAll('key: ticket-${input.number}', 'key: "${input.number}@example.test"').replace(/    on_failure:\n[\s\S]*?then: stop\n/, '') }))
    expect(says).toEqual([['first', 'failed', expect.stringContaining('The key of a document stands in its address and in lists, and this one holds something that is hidden here.')]])
  }, 90_000)
})
