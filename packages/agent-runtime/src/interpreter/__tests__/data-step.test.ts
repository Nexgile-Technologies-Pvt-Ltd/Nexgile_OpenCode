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
