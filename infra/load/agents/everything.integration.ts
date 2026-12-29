/** The work of A7 (FIN-5, #2091), small: people who talk, events of a shop, programs in boxes and reports, on two programs of the Runtime. The boxes are processes of this machine here. */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { answeringBoxes } from '../../../apps/agent-runtime/src/__tests__/made-up-boxes.ts'
import { giveCases } from './drive.ts'
import { allowBoxes, type Done, everythingFiles, everythingSettings, keepAtWork, openPages, ORDER_EVENT, sendOrders, talk, TOTAL } from './everything.ts'
import { Installation, until } from './installation.ts'

const MINUTE = 60_000
let installation: Installation
let boxes: Awaited<ReturnType<typeof answeringBoxes>>
beforeAll(async () => {
  const programs = new ProcessBoxes()
  boxes = await answeringBoxes((call) => programs.run(call))
  installation = await Installation.open({ files: everythingFiles(), event: ORDER_EVENT, settings: everythingSettings(/http:[^']+/.exec(boxes.settings)![0]), env: { LOAD_BOXES: boxes.env.BOXES_KEY! }, allows: allowBoxes, programs: 2, company: { modelMs: 100 } })
}, 2 * MINUTE)
afterAll(async () => {
  await installation?.close()
  await boxes?.stop()
}, MINUTE)

it('everything at the same moment: each answer, event, sum, report and payment is there once, and the pages of the Console answer', async () => {
  const people = await installation.crowd(4, 'employee')
  await giveCases(installation, { ratePerSecond: 5, count: 1 })
  const [run] = await installation.owner<Array<{ id: string }>>`select id from runs limit 1`
  const untilMs = performance.now() + 8_000
  const [talks, orders, sums, reports, looked] = await Promise.all([
    talk(installation, people, { untilMs, pauseMs: 1_000 }),
    sendOrders(installation, { ratePerSecond: 5, count: 40 }),
    keepAtWork(installation, 'sum', { atOnce: 2, untilMs, input: { seconds: 1 } }),
    keepAtWork(installation, 'report', { atOnce: 1, untilMs }),
    openPages(installation, run!.id, untilMs),
  ])
  expect([talks, orders, sums, reports].flatMap(({ tally }: Done) => tally.notes().filter((note) => !/^(turn\.ended|answer 202|done)\b/.test(note)))).toEqual([])
  expect(looked.tally.notes().filter((note) => !note.startsWith('answer 200'))).toEqual([])
  expect(looked.answersMs.length).toBeGreaterThan(20)

  // each of the four asked more than once, and has every answer
  expect(new Set([...talks.given].map((one) => one.split('/')[0])).size).toBe(4)
  expect(talks.given.size).toBeGreaterThan(4)
  expect(talks.tookMs.length).toBe(talks.given.size)

  const states = () => installation.owner<Array<{ workflow: string; state: string; count: number }>>`select workflow, state, count(*)::int as count from runs where workflow in ('order', 'sum', 'report') group by 1, 2 order by 1, 2`
  await until('the end of the orders', async () => (await states()).every(({ state }) => state === 'done'), MINUTE)
  expect(orders.given.size).toBe(40)
  expect([...(await states())]).toEqual([
    { workflow: 'order', state: 'done', count: 40 },
    { workflow: 'report', state: 'done', count: reports.given.size },
    { workflow: 'sum', state: 'done', count: sums.given.size },
  ])
  // the program in the box really added the rows up
  const right = await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow = 'sum' and output->>'total' = ${TOTAL}`
  expect(right[0]!.count).toBe(sums.given.size)
}, 3 * MINUTE)
