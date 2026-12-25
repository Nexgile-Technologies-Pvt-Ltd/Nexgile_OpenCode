/**
 * Made-up workflows that fail, and a person who lets the failed step go again after what it needs has been repaired, until the run is done or
 * nothing can be repaired. Each time the run has to stand where it would, had this one thing worked at once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { expected } from '../../interpreter/__tests__/random-workflows.ts'
import type { StoppedBy } from '../../stops/index.ts'
import { fatesOf, MadeUpPlay } from './made-up-play.ts'
import { RunsWorld } from './world.ts'

let w: RunsWorld
let p: MadeUpPlay
beforeAll(async () => {
  w = await RunsWorld.open()
  p = new MadeUpPlay(w)
}, 30_000)
afterAll(() => w?.drop())

test('100 of them side by side', async () => {
  const runs = await p.play(Array.from({ length: 100 }, (_, at) => 11_000 + at))
  const again = runs.filter(({ retries }) => retries.length > 0)
  expect(again.length).toBeGreaterThan(20)
  expect(again.filter(run => expected(run.made, fatesOf(run)).result === 'done').length).toBeGreaterThan(5)
  // What a step had asked for and started because of a failure is done anew in some of them
  expect((await w.sql`select count(*)::int as n from questions where request_key like '%/back-%'`)[0].n).toBeGreaterThan(0)
  expect((await w.sql`select count(*)::int as n from run_steps where kind = 'workflow' and key like '%/back-%'`)[0].n).toBeGreaterThan(0)
}, 90_000)

test('others of them, while the process ends whenever they have come a little further', async () => {
  let last = 0
  let stops = 0
  // On a busy machine they come further between two looks, and the process ends less often: then others follow
  for (let first = 11_100; stops <= 10; first += 30) {
    await p.play(Array.from({ length: 30 }, (_, at) => first + at), async () => {
      const [{ steps }] = (await w.sql`select count(*)::int as steps from agent_engine.steps`) as [{ steps: number }]
      if (steps < last + 15) return
      last = steps
      stops++
      await w.restart()
    })
  }
}, 120_000)

test('others of them, while an operator pauses a run, a workflow or the whole area again and again', async () => {
  const otto: StoppedBy = { kind: 'person', id: 'otto' }
  const COVERS = ['area', 'run', 'area', 'workflow'] as const
  let held: { stopId: string; rounds: number } | null = null
  let count = 0
  const stopped = async () => ((await w.sql`select count(*)::int as n from run_events where type = 'run.stopped'`) as [{ n: number }])[0].n
  const before = await stopped()
  // On a busy machine a stop is over again before many runs have come to it: then others follow
  for (let first = 13_000; (await stopped()) - before <= 10; first += 50) {
    await p.play(Array.from({ length: 50 }, (_, at) => first + at), async () => {
      if (held && --held.rounds === 0) {
        // the stop of a run ends with it
        expect(await w.switches.lift('finance', held.stopId, 'Repaired.', otto)).toBeOneOf(['lifted', 'over'])
        held = null
      } else if (!held) {
        const [open] = (await w.sql`select id, workflow from runs where ended_at is null order by state = 'running' desc, id limit 1`) as Array<{ id: string; workflow: string }>
        const covers = COVERS[count++ % COVERS.length]!
        const result = open && (await w.switches.set('finance', { covers, id: { run: open.id, workflow: open.workflow, area: null }[covers], form: 'pause', reason: 'Odd amounts.' }, otto))
        if (result?.kind === 'set') held = { stopId: result.stop.stopId, rounds: 2 + (count % 3) }
      }
      await w.keeper.round()
    })
  }
  expect(await w.sql`select * from stopped_runs`).toHaveLength(0)
  expect(w.warnings).toEqual([])
}, 90_000)
