/**
 * The tests of the example package `opening-hours` (CNX-10), with the whole program and its real connector: only the web comes from the test itself,
 * and no request leaves.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { ScriptAnswer } from './scripted-model.ts'

let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  // it searches, opens the first page, and answers with what stands there
  world.model.script = ({ input, answers: [found, page] }): ScriptAnswer => {
    if (found === undefined) return { tool: 'search-web', input: { words: String(input.question).replace(/[?]/g, '') } }
    const address = /https:\/\/[^"\s\\]+/.exec(found)?.[0]
    if (address === undefined) return { says: { answer: 'No page says it.', pages: [] } }
    if (page === undefined) return { tool: 'read-page', input: { address, question: String(input.question) } }
    return { says: { answer: /opens at \d+:\d+[^.]*\./.exec(page)?.[0] ?? 'The page does not say it.', pages: [address] } }
  }
  bench = world.bench({}, world.settings())
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

const packageWith = (tests: Record<string, string> = {}): AgentPackage => {
  const more = Object.entries(tests).map(([id, text]): [string, Uint8Array] => [`tests/${id}.yaml`, new TextEncoder().encode(`id: ${id}\ntitle: ${id}\nworkflow: customs-question\nat: 2027-02-01T09:00:00Z\nperson: { account: mia, roles: [role:employee] }\ninput: { question: "When does customs open in Hamburg?" }\n${text}`)])
  const read = readPackage(new Map([...exampleFiles('opening-hours'), ...more]))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => results.map(({ test: id, result, problem, failures }) => [id, result, problem ? `${problem.code}: ${problem.message}` : null, failures.map(({ message }) => message)])

test('the search, the page and the answer with its address: the settings of the area need no web at all, and nothing is asked outside', async () => {
  const pkg = packageWith({
    // a page that is not allowed is not opened, also when the search of the test would have it
    'other-site': 'start: { the-web: [{ address: "https://customs-help.example.net/", title: Customs Hamburg opens, text: It opens at 5:00. }] }\nexpect: { result: answered, output: ["${output.answer} == \\"No page says it.\\"", "len(${output.pages}) == 0"] }\n',
    nothing: 'expect: { result: answered, output: ["${output.answer} == \\"No page says it.\\""] }\n',
    away: 'start: { the-web: [{ address: "https://customs.example.test/offices/hamburg", title: Customs Hamburg opens, text: It opens at 7:30. }] }\nfaults: [{ connection: the-web, fault: error_500, times: 1 }]\nexpect: { result: answered, output: ["contains(${output.answer}, \\"7:30\\")"] }\n',
  })
  expect(saysOf(await runTests(bench, pkg))).toEqual(['away', 'customs-in-hamburg', 'nothing', 'other-site'].map((id) => [id, 'passed', null, []]))
}, 60_000)
