/**
 * Everything at the same moment, as in A7 (FIN-5, #2091), while the database is away, the clock of the machine jumps by an hour, and the disk of the database is full.
 * What was taken has to be there once in the end, also when the sender had to ask again.
 *
 *     AGENTS_LOAD_AWAY_MS=60000 bun run test:platform everything-goes-wrong       the database is away for a minute, in place of some seconds
 *     AGENTS_LOAD_FULL=1                                                          as much at once as in A7, in place of a tenth of it and less
 *     AGENTS_LOAD_TROUBLE='<command>'                                             does something to PostgreSQL and undoes it, such as filling its disk
 */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { ProcessBoxes } from '@nexgile/agent-runtime/box/testing'
import { answeringBoxes } from '../../../apps/agent-runtime/src/__tests__/made-up-boxes.ts'
import { Approver, giveCases } from './drive.ts'
import { allowBoxes, type Done, everythingFiles, everythingSettings, keepAtWork, openPages, ORDER_EVENT, sendOrders, talk, TOTAL } from './everything.ts'
import { Door } from './faults/door.ts'
import { Installation, ownDatabase, until } from './installation.ts'
import { compared } from './scenario.ts'

const MINUTE = 60_000
const AWAY_MS = Number(process.env.AGENTS_LOAD_AWAY_MS || 6_000)
const TROUBLE = process.env.AGENTS_LOAD_TROUBLE
const LOAD = process.env.AGENTS_LOAD_FULL === '1' ? { people: 200, pauseMs: 15_000, orders: 50, sums: 20, reports: 10, refunds: 1 } : { people: 6, pauseMs: 1_000, orders: 5, sums: 2, reports: 1, refunds: 2 }
const WORK_MS = 28_000 + AWAY_MS
/** Whoever hears one of these asks again, as every program does that calls us. */
const LATER = /^(answer (0|429|503)|no answer|the stream ended|given up)\b/

let installation: Installation
let boxes: Awaited<ReturnType<typeof answeringBoxes>>
let door: Door
beforeAll(async () => {
  const programs = new ProcessBoxes()
  boxes = await answeringBoxes((call) => programs.run(call))
  door = await Door.before(ownDatabase())
  installation = await Installation.open({
    files: everythingFiles(), event: ORDER_EVENT, settings: everythingSettings(/http:[^']+/.exec(boxes.settings)![0]), env: { LOAD_BOXES: boxes.env.BOXES_KEY! },
    allows: allowBoxes, programs: 2, movesClock: true, databaseAt: door.address, startsAgain: 1_000,
  })
}, 2 * MINUTE)
afterAll(async () => {
  await installation?.close()
  await door?.close()
  await boxes?.stop()
}, MINUTE)

it('nothing that was taken is lost or done twice while the database is away and the clock jumps, and afterwards everything goes on', async () => {
  const people = await installation.crowd(LOAD.people, 'employee')
  const first = await giveCases(installation, { ratePerSecond: 5, count: 1 })
  const [run] = await installation.owner<Array<{ id: string }>>`select id from runs limit 1`
  const approver = new Approver(installation, 500)
  const untilMs = performance.now() + WORK_MS
  const troubles = (async (): Promise<string[]> => {
    const happened: string[] = []
    await Bun.sleep(5_000)
    await door.shutFor(AWAY_MS)
    happened.push('the database was away')
    await Bun.sleep(5_000)
    // somebody has set it wrong, in both directions, and put it right
    for (const hours of [1, -1, 0]) {
      await installation.wrongClock(hours)
      await Bun.sleep(3_000)
    }
    happened.push('the clock jumped')
    if (TROUBLE) {
      await Bun.sleep(3_000)
      const code = await Bun.spawn(['sh', '-c', TROUBLE], { stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' }).exited
      happened.push(`the command ended with ${code}`)
    }
    return happened
  })()
  const [talks, orders, sums, reports, looked, given] = await Promise.all([
    talk(installation, people, { untilMs, pauseMs: LOAD.pauseMs }),
    sendOrders(installation, { ratePerSecond: LOAD.orders, count: Math.round((LOAD.orders * WORK_MS) / 1000) }),
    keepAtWork(installation, 'sum', { atOnce: LOAD.sums, untilMs, input: { seconds: 1 } }),
    keepAtWork(installation, 'report', { atOnce: LOAD.reports, untilMs }),
    openPages(installation, run!.id, untilMs),
    giveCases(installation, { ratePerSecond: LOAD.refunds, count: Math.round((LOAD.refunds * WORK_MS) / 1000), run: 'wrong-' }),
  ])
  expect(await troubles).toEqual(['the database was away', 'the clock jumped', ...(TROUBLE ? ['the command ended with 0'] : [])])

  const failures = await installation.owner<Array<{ workflow: string; error: string }>>`select workflow, error::text as error from runs where state not in ('done', 'waiting', 'running', 'queued') and workflow not like 'chat:%'`
  expect([...failures]).toEqual([])
  // no other word than "later" to anybody, and no page with a mistake of ours
  const words = [talks, orders, sums, reports, given].flatMap(({ tally }: Pick<Done, 'tally'>) => tally.notes()).filter((note) => !/^(turn\.ended|answer 202|done|started|was there already)\b/.test(note) && !LATER.test(note))
  expect(words).toEqual([])
  expect(looked.tally.notes().filter((note) => !note.startsWith('answer 200') && !LATER.test(note))).toEqual([])

  // whatever was taken has ended well, each once
  const open = async () => (await installation.owner<Array<{ count: number }>>`select count(*)::int as count from runs where workflow not like 'chat:%' and ended_at is null`)[0]!.count
  await until('the end of the work', async () => (await open()) === 0, 5 * MINUTE).catch(async (error: Error) => {
    throw new Error(`${error.message}: ${JSON.stringify(await installation.owner`select workflow, state, count(*)::int as count from runs group by 1, 2`)}`)
  })
  await approver.stop()
  const ended = await installation.owner<Array<{ workflow: string; state: string; count: number }>>`select workflow, state, count(*)::int as count from runs where workflow in ('order', 'sum', 'report', 'refund') group by 1, 2 order by 1, 2`
  expect(ended.filter(({ state }) => state !== 'done')).toEqual([])
  const [counts] = await installation.owner<Array<{ right: number; sums: number }>>`select count(*) filter (where output->>'total' = ${TOTAL})::int as right, count(*)::int as sums from runs where workflow = 'sum'`
  expect(counts!.right).toBe(counts!.sums)
  const accepted = new Set([...first.accepted, ...given.accepted])
  const { result } = await compared(installation, accepted)
  expect(result).toMatchObject({ right: accepted.size, doubled: 0, lost: 0, silent: 0, unknown: 0, notThere: 0, strange: 0, examples: [] })
  // each event that was taken is one run, and no order came to two
  const orderRuns = await installation.owner<Array<{ id: string; key: string }>>`select r.id, c.key from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.workflow = 'order'`
  expect(orderRuns.length).toBe(new Set(orderRuns.map(({ key }) => key)).size)
  expect([...orders.given].filter((id) => !orderRuns.some((one) => one.id === id))).toEqual([])
  // whoever talked has an answer to the last question, or was told that there is none, and can go on
  const again = await talk(installation, people, { untilMs: performance.now() + 4_000, pauseMs: 1_000 })
  expect(again.tally.notes().filter((note) => !note.startsWith('turn.ended'))).toEqual([])
  expect(again.tookMs.length).toBeGreaterThanOrEqual(people.length)
}, 12 * MINUTE)
