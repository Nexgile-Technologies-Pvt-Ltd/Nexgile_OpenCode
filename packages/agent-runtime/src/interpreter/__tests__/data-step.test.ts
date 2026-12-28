/** A step that calculates: what one of its kind can do that no other one can. The rest stands with the kinds of steps. */
import { expect, test } from 'bun:test'
import { MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'

const data = (results: string) => flow(`- { id: made, title: Made, kind: data, results: ${results} }\n- { id: done, title: Done, kind: end, result: closed }`)
const LONG = '{ lines: { each: "${input.list}", fields: { text: "lower(join(unique(${input.list}), \\"\\"))", all: "len(where(${input.list}, \\"==\\", ${item}))" }, only: true } }'
const list = Array.from({ length: 2_000 }, (_, at) => `R-${at % 50}`)

test('results that need each other are found before anything is done', async () => {
  const workflows = new MemoryWorkflows(data('{ a: "${steps.made.output.b} + 1", b: "${steps.made.output.a} + 1" }'))
  const { problem } = await workflows.run('flow')
  expect(problem).toMatchObject({ code: 'cannot_run', message: expect.stringContaining('"a" → "b" → "a" need each other') })
  expect(workflows.record.of('run-flow', 'step.started')).toEqual([])
})

test('a result that is called "results" does not wait for itself', async () => {
  const workflows = new MemoryWorkflows(data('{ results: "len(${input.list})", twice: "${steps.made.output.results} * 2" }'))
  await workflows.run('flow', { list: ['a'] })
  expect(workflows.record.of('run-flow', 'step.finished')[0]).toMatchObject({ output: { results: 1, twice: 2 } })
})

const ROWS = '{ lines: { rows_of: "${input.file}", language: de, columns: { part: { heading: Part number }, pieces: { type: whole }, price: { type: decimal, optional: true } } }, dear: "where(${steps.made.output.lines}, \\"price\\", \\">\\", 10)" }'
const TABLE = 'Part number;pieces;price\nP-10;3;1.234,50\nP-20;4;\nP-30;1;0,05\n'

test('the rows of a file are data for the other results, and the record says how many were taken and none of them', async () => {
  const workflows = new MemoryWorkflows(data(ROWS), { tables: { 'file-1': TABLE } })
  expect((await workflows.run('flow', { file: 'file-1' })).problem).toBeNull()
  expect(workflows.record.of('run-flow', 'step.finished')[0]).toMatchObject({ output: { lines: [{ part: 'P-10', pieces: 3, price: '1234.50' }, { part: 'P-20', pieces: 4 }, { part: 'P-30', pieces: 1, price: '0.05' }], dear: [{ part: 'P-10' }] } })
  expect(workflows.record.of('run-flow', 'file.rows')).toEqual([{ type: 'file.rows', v: 1, step: 'made', file: 'file-1', result: 'lines', sheet: null, rows: 3 }])
})

test('a cell that is not what its column says ends the step with its place, and nothing is said to be taken', async () => {
  const workflows = new MemoryWorkflows(data(ROWS), { tables: { 'file-1': TABLE.replace(';4;', ';four;') } })
  expect((await workflows.run('flow', { file: 'file-1' })).problem).toMatchObject({ code: 'expression', message: expect.stringContaining('results.lines.rows_of: In row 3 the cell of "pieces" (B3) is not a whole number.') })
  expect(workflows.record.of('run-flow', 'file.rows')).toEqual([])
})

test('a file that nobody gave this case is none, whatever stands in the field', async () => {
  const workflows = new MemoryWorkflows(data(ROWS), { tables: { 'file-1': TABLE } })
  expect((await workflows.run('flow', { file: 'file-2' })).problem).toMatchObject({ message: expect.stringContaining('Nobody has given this case such a file.') })
})

test('it ends while the file is read when somebody cancels the run', async () => {
  const workflows = new MemoryWorkflows(data(ROWS), { tables: { 'file-1': `${TABLE}${'P-1;1;1\n'.repeat(150_000)}` } })
  const runId = await workflows.start('flow', { file: 'file-1' })
  setTimeout(() => void workflows.cancel(runId), 100)
  const began = performance.now()
  expect((await workflows.play(runId)).result).toBe('canceled')
  expect(performance.now() - began).toBeLessThan(1_000)
}, 20_000)

test('a long calculation lets others go on: none waits for more than a moment', async () => {
  const workflows = new MemoryWorkflows(data(LONG))
  let [last, longest, turns] = [performance.now(), 0, 0]
  const beside = setInterval(() => {
    const now = performance.now()
    longest = Math.max(longest, now - last)
    last = now
    turns++
  }, 1)
  const { problem } = await workflows.run('flow', { list })
  clearInterval(beside)
  expect(problem).toBeNull()
  expect(turns).toBeGreaterThan(5)
  expect(longest).toBeLessThan(1_000)
}, 60_000)

test('it ends in the middle when somebody cancels the run', async () => {
  const workflows = new MemoryWorkflows(data(LONG))
  const runId = await workflows.start('flow', { list })
  setTimeout(() => void workflows.cancel(runId), 50)
  const began = process.cpuUsage()
  expect((await workflows.play(runId)).result).toBe('canceled')
  expect(workflows.record.of(runId, 'step.finished').map(({ step, result }) => `${step} ${result}`)).toEqual(['made canceled'])
  // and nothing goes on calculating behind the back of the run: the whole list would take several times as long
  await Bun.sleep(1_000)
  const { user, system } = process.cpuUsage(began)
  expect((user + system) / 1_000).toBeLessThan(700)
}, 60_000)
