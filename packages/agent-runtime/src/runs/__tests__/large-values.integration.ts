/** A run whose values grow with each step, on the real engine: it fails, what is too large is nowhere, and the runs beside it go on. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { RunsWorld } from './world.ts'

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

const LIMIT = 20_000_000
const twice = Array.from({ length: 30 }, (_, i) => {
  const text = i === 0 ? '${input.invoiceId}' : `\${steps.s${i - 1}.output.text}`
  return `- { id: s${i}, title: S, kind: repeat, max: 1, until: "true", steps: [{ id: w${i}, title: W, kind: code, connection: own, function: one, version: "1", output: { type: integer } }], output: { text: "${text}${text}" } }`
}).join('\n')

test('a value that doubles with each step ends its run, also when a person lets it go again after a restart', async () => {
  const beside = flow('- { id: ask, title: A, kind: ask, to: role:finance-lead, question: Why?, form: [{ id: why, label: Why, kind: text }], deadline: 1d }')
  const other = await w.start(beside)
  const { questionId } = await w.question(other)

  const runId = await w.start(flow(twice), { invoiceId: 'x'.repeat(1_000) })
  const problem = { code: 'value_too_large', message: expect.stringContaining('This would hold more than 20 million characters'), details: { step: 's14' } }
  expect(await w.over(runId)).toEqual({ result: 'failed', output: null, problem })
  // s13 gave 16 million characters
  expect(await w.states(runId)).toMatchObject({ s13: 'done', s14: 'failed' })
  const sizes = (await w.sql`select max(coalesce(output_size, 0))::int as most from run_steps where run_id = ${runId}`) as Array<{ most: number }>
  expect(sizes[0]!.most).toBeWithin(LIMIT * 0.8, LIMIT)
  expect((await w.events(runId, 'step.finished')).at(-1)).toMatchObject({ step: 's14', result: 'failed', problem: { code: 'value_too_large' } })

  await w.restart()
  expect(await w.engine.retryStep({ runId, step: 's14/1@output', by: 'hugo', reason: 'Once more.' })).toBe('started')
  await w.until(async () => (await w.events(runId, 'run.finished')).length === 2, 'the second end')
  expect((await w.over(runId)).problem).toEqual(problem)

  await w.questions.answer({ areaId: 'finance', questionId, person: 'lea', answer: { why: 'Because.' } })
  expect((await w.over(other)).result).toBe('done')
}, 60_000)
