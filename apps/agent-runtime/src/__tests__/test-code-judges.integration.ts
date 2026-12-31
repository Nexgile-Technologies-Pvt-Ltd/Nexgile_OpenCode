/**
 * Judges that are programs in `nexgile-agents test` (EVA-5), as somebody has them in a terminal: the built command, a model over HTTP that reads
 * the bills, and a service whose boxes are processes of this machine. infra/tests/agent-box.test.ts has the walls of a real box. docs/agents/judges.md is the guide.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { madeInvoices } from '../../../../packages/agent-runtime/src/code/__tests__/invoices.ts'
import type { BoxEnd, JsonObject } from '@nexgile/agent-runtime/contracts'
import { startScriptedModel, type ScriptedModelServer } from '../package-tests/__tests__/scripted-model.ts'
import { READ, readsBills, writeBills } from './bills-package.ts'
import { devFolders, type DevFolders } from './dev-command.ts'
import { answeringBoxes } from './made-up-boxes.ts'

let folders: DevFolders
let service: Awaited<ReturnType<typeof answeringBoxes>>
let model: ScriptedModelServer
let boxes: ProcessBoxes
let refuses: BoxEnd | null
beforeAll(async () => {
  model = startScriptedModel()
  ;[folders, service] = await Promise.all([devFolders(), answeringBoxes((call) => refuses ?? boxes.run(call))])
}, 60_000)
afterAll(async () => {
  await Promise.all([service?.stop(), model?.stop()])
  await folders?.remove()
}, 60_000)
beforeEach(() => {
  boxes = new ProcessBoxes()
  refuses = null
  Object.assign(model, { script: readsBills(), refuses: null, calls: 0 })
})

const settings = (): string => `models:
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  roles: { main: { connection: own, model: made-up-1, prices: { input: "1.00", output: "2.00" } } }
network: { noProxy: [127.0.0.1] }
${service.settings}`
let made = 0
function example(options: Parameters<typeof writeBills>[1] = {}): string {
  const folder = writeBills(join(folders.root, `bills-${++made}`), options)
  writeFileSync(join(folder, '.nexgile-dev.yaml'), settings())
  return folder
}
interface Judged { judge: string; result: number | null; good: boolean | null; reason: string; asked: number; costUsd: string; severity?: string | null; at?: JsonObject }
interface Result { test: string; result: string; judges: Judged[] }
async function run(folder: string, ...options: string[]): Promise<{ exit: number | null; error: string; results: Result[]; of(test: string, judge: string): Judged }> {
  const { exit, error } = await folders.call(['test', folder, '--json', ...options], service.env)
  const { results = [] } = JSON.parse(/^\{$/m.test(error) ? error.slice(error.search(/^\{$/m)) : '{}') as { results?: Result[] }
  return { exit, error, results, of: (test, judge) => results.find((one) => one.test === test)!.judges.find((one) => one.judge === judge)! }
}

test('the judges of the package run in the boxes: the total, the dates and the shape, and no model is asked for a judgement', async () => {
  const said = await run(example())
  expect({ exit: said.exit, error: said.error }).toMatchObject({ exit: 0 })
  expect(said.results.map(({ test, result }) => [test, result]).toSorted()).toEqual([['two-lines', 'passed'], ['with-a-discount', 'passed']])
  expect(said.of('two-lines', 'sums')).toMatchObject({ result: 1, good: true, reason: '2 lines make 124.50', asked: 0, costUsd: '0', severity: null })
  expect(said.of('with-a-discount', 'sums')).toMatchObject({ result: 1, reason: '2 lines make 180.00' })
  expect(said.of('two-lines', 'dates')).toMatchObject({ result: 1, good: true })
  expect(said.of('two-lines', 'shape')).toMatchObject({ result: 5, good: true })
  expect(model.calls).toBe(2)
  expect(boxes.seen).toHaveLength(6)
  expect(boxes.seen.every(({ sites, writtenBy }) => sites.length === 0 && writtenBy === 'people')).toBe(true)
}, 60_000)

test('a wrong total fails the test with the reason, the field and how bad that is. The value of the file is the limit', async () => {
  model.script = readsBills({ ...READ, 'INV-0001': { ...READ['INV-0001']!, total: '124.52' } })
  const wrong = await run(example({ tests: ['two-lines'], files: { 'tests/two-lines.yaml': 'id: two-lines\ntitle: Two lines\nagent: bill-reader\ninput: { bill: INV-0001 }\nexpect: { judges: [{ judge: sums }] }\n' } }))
  expect(wrong.exit).toBe(1)
  expect(wrong.of('two-lines', 'sums')).toMatchObject({ result: 0, good: false, severity: 'critical', reason: 'total: 124.52 is not 124.50', at: { fields: ['total'] } })
  const wide = 'id: sums\ntitle: Sums are right\ncode: { language: python, script: sums, values: { tolerance: "0.05" } }\nsees: []\nfor: every_test\n'
  const right = await run(example({ tests: ['two-lines'], files: { 'judges/sums.yaml': wide, 'tests/two-lines.yaml': 'id: two-lines\ntitle: Two lines\nagent: bill-reader\ninput: { bill: INV-0001 }\nexpect: { judges: [{ judge: sums }] }\n' } }))
  expect([right.exit, right.of('two-lines', 'sums').result]).toEqual([0, 1])
}, 60_000)

test('in a hundred bills it finds the twenty planted mistakes and nothing else, whichever of the two languages it is in', async () => {
  const all = madeInvoices()
  model.script = readsBills(Object.fromEntries(all.map(({ invoice }) => [invoice.number, invoice as unknown as JsonObject])))
  const other = 'id: again\ntitle: Sums are right, once more\ncode: { language: javascript, script: again, values: { tolerance: "0.01" } }\nsees: []\nfor: every_test\n'
  const { beginWith } = await import('@nexgile/agent-spec/judges')
  const folder = example({
    tests: [], files: {
      'judges/again.yaml': other, 'scripts/again.js': beginWith('sums').programs.javascript, 'judges/dates.yaml': null, 'scripts/dates.js': null, 'judges/shape.yaml': null, 'scripts/shape.py': null,
      ...Object.fromEntries(all.map(({ invoice: { number } }) => [`tests/${number.toLowerCase()}.yaml`, `id: ${number.toLowerCase()}\ntitle: ${number}\nagent: bill-reader\ninput: { bill: ${number} }\nexpect: { judges: [{ judge: sums }] }\n`])),
    },
  })
  const said = await run(folder)
  expect(said.results).toHaveLength(all.length)
  const found = (judge: string) => all.filter(({ invoice }) => said.of(invoice.number.toLowerCase(), judge).result === 0).map(({ invoice }) => invoice.number)
  const planted = all.filter((one) => one.planted !== null).map(({ invoice }) => invoice.number)
  expect(planted).toHaveLength(20)
  expect(found('sums')).toEqual(planted)
  expect(found('again')).toEqual(planted)
  expect(all.map(({ invoice }) => said.of(invoice.number.toLowerCase(), 'again').reason)).toEqual(all.map(({ invoice }) => said.of(invoice.number.toLowerCase(), 'sums').reason))
}, 120_000)

describe('a program that goes wrong is no bad answer', () => {
  const alone = (program: string) => ({ tests: ['two-lines'], files: { 'scripts/sums.py': program } })
  test.each([
    ['gives 7', 'def judge(seen, tolerance):\n    return {"mark": len(seen["output"]["lines"]) + 5, "reason": "much"}\n', '"Sums are right" was not judged: The program gave the mark 7, and this judge says "right" or "wrong"'],
    ['reads a field that is not there', 'def judge(seen, tolerance):\n    lines = seen["output"]["rows"]\n    return {"mark": "right"}\n', '"Sums are right" was not judged: The program has a mistake in line 2: “rows” is not there.'],
    ['needs a package that is not in the box', 'import importlib\n\ndef judge(seen, tolerance):\n    importlib.import_module("no_such_package")\n    return {"mark": "right"}\n', 'there is no “no_such_package” in the box'],
  ])('one that %s', async (_, program, words) => {
    const said = await run(example(alone(program)))
    expect(said.exit).toBe(1)
    expect(said.results[0]!.result).toBe('could_not_run')
    expect(said.of('two-lines', 'sums')).toMatchObject({ result: null, good: null })
    expect(JSON.stringify(said.results[0])).toContain(JSON.stringify(words).slice(1, -1))
    // the other two have judged all the same
    expect(said.of('two-lines', 'shape').result).toBe(5)
  }, 60_000)

  test('one that never ends, or prints without an end, was broken off, and the test says which limit it was', async () => {
    refuses = { kind: 'broke_off', limit: 'time', output: '', errors: '', times: { waitedMs: 0, startMs: 1, tookMs: 10_000 } }
    const said = await run(example({ tests: ['two-lines'] }))
    expect(said.exit).toBe(1)
    expect(said.of('two-lines', 'sums').reason).toContain('The program was broken off: it took longer than 10 seconds.')
    expect(said.of('two-lines', 'dates').reason).toContain('it took longer than 5 seconds')
  }, 60_000)
})
