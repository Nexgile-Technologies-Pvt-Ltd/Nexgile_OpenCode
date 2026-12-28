/**
 * The made-up workflows that fail and are repaired, behind the real gateway: people say yes or no to most of their actions, what an action
 * rests on is read again before it, and an operator pauses them. The books of the finance system say what was really done.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { madeUpWorkflow } from '../../interpreter/__tests__/random-workflows.ts'
import type { StoppedBy } from '../../stops/index.ts'
import { MadeUpFinance, optionsOf, sharesAnAction } from './made-up-finance.ts'
import { MadeUpPlay } from './made-up-play.ts'
import { RunsWorld } from './world.ts'

let w: RunsWorld
let finance: MadeUpFinance
let p: MadeUpPlay
beforeAll(async () => {
  w = await RunsWorld.open()
  finance = new MadeUpFinance(w)
  p = new MadeUpPlay(w, finance)
}, 30_000)
afterAll(() => w?.drop())

/** How many events the runs have by now. */
const events = async (): Promise<number> => (await w.sql`select count(*)::int as n from run_events` as [{ n: number }])[0].n

test('100 of them side by side: each ends as with a gateway in memory, and is booked as it was told', async () => {
  const runs = await p.play(Array.from({ length: 100 }, (_, at) => 21_000 + at))
  expect(runs.filter(({ retries }) => retries.length > 0).length).toBeGreaterThan(10)
  expect(finance.said.yes).toBeGreaterThan(20)
  expect(finance.said.no).toBeGreaterThan(0)
}, 90_000)

test('others of them, while the process ends whenever they have come a little further', async () => {
  let [last, stops] = [await events(), 0]
  for (let first = 21_100; stops < 4; first += 15) {
    await p.play(Array.from({ length: 15 }, (_, at) => first + at), async () => {
      const now = await events()
      if (now < last + 25) return
      last = now
      stops++
      await w.restart()
    })
  }
}, 120_000)

test('others of them, while an operator pauses a run, a workflow or the whole area, often in the moment before a call leaves', async () => {
  const otto: StoppedBy = { kind: 'person', id: 'otto' }
  const COVERS = ['area', 'run', 'area', 'workflow'] as const
  let held: string | null = null
  let [last, count, calls] = [await events(), 0, 0]
  let isPausing = false
  const pause = async () => {
    // Two calls can leave at the same moment. The test lifts one stop at a time: a second one would hold its runs for ever
    if (held || isPausing) return
    isPausing = true
    await pauseOne().finally(() => (isPausing = false))
  }
  const pauseOne = async () => {
    const [open] = (await w.sql`select id, workflow from runs where ended_at is null order by state = 'running' desc, id limit 1`) as Array<{ id: string; workflow: string }>
    const covers = COVERS[count % COVERS.length]!
    const result = open && (await w.switches.set('finance', { covers, id: { run: open.id, workflow: open.workflow, area: null }[covers], form: 'pause', reason: 'Odd amounts.' }, otto))
    if (result?.kind !== 'set') return
    held = result.stop.stopId
    count++
  }
  finance.inTheLastMoment = async () => {
    if (calls++ % 2 === 0) await pause()
  }
  // In these, steps side by side wait for the same yes
  const seeds = Array.from({ length: 1_500 }, (_, at) => 22_000 + at).filter(seed => sharesAnAction(madeUpWorkflow(seed, optionsOf(seed))))
  while (count < 30) {
    await p.play(seeds.splice(0, 12), async () => {
      if (held) {
        // the stop of a run ends with it
        expect(await w.switches.lift('finance', held, 'Repaired.', otto)).toBeOneOf(['lifted', 'over'])
        held = null
        last = await events()
      } else if ((await events()) > last + 25) await pause()
      await w.keeper.round()
    })
  }
  finance.inTheLastMoment = async () => {}
  expect(await w.sql`select * from stopped_runs`).toHaveLength(0)
  expect(w.warnings).toEqual([])
}, 120_000)
