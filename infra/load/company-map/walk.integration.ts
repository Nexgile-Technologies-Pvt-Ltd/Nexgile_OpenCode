/**
 * The walk over the company map (PRV-4, #2479) in under five minutes: six people over the small made-up company, a dozen kept answers in the same minute, one draft, some of the troubles and
 * twenty broken questions. It asks whether an answer was half or wrong, whether something was done twice or lost, and whether something is left. How fast it is depends on what else the machine
 * does, so that is asked by `bun run load:run --scenario M1`, alone on a machine. The two databases are containers, so it needs Docker.
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { hasDocker } from '../agents/container.ts'
import type { TroubleId } from './troubles.ts'
import { type MapRun, walk } from './walk.ts'
import { sizeAt } from './world.ts'

const MINUTE = 60_000
const SOME: ReadonlyArray<readonly TroubleId[]> = [['away'], ['database'], ['middle', 'closed'], ['password', 'worker']]

describe.skipIf(!(await hasDocker()))('the company map with many at once', () => {
  let run: MapRun
  const lines: string[] = []
  const said = () => lines.join('\n')
  beforeAll(async () => {
    run = await walk({ size: sizeAt(0.1), quietMs: 80_000, troubles: SOME, breaks: 20, questions: 3, log: (line) => lines.push(line) })
  }, 20 * MINUTE)

  // long enough for the minute in which the clock looks
  it('without trouble everybody gets the known answer', () => {
    // the walk is a walk: each part did something
    expect(run.learned.questions).toBeGreaterThan(10)
    expect(run.quiet.asked).toBeGreaterThan(5)
    expect(run.quiet.clock.count).toBe(run.size.schedules)
    expect([run.quiet.without, run.quiet.wrong], said()).toEqual([[], []])
  })

  it('what breaks ends in a sentence and never in another number, and after it everything goes on by itself', () => {
    expect(run.troubles.map(({ ids }) => ids)).toEqual(SOME.map((ids) => [...ids]))
    expect(run.troubles.flatMap(({ what, wrong }) => wrong.map((one) => `${what}: ${one}`)), said()).toEqual([])
    expect(run.troubles.flatMap(({ what, comparison }) => comparison.differences.map((one) => ({ after: what, ...one }))), said()).toEqual([])
    for (const { what, comparison } of run.troubles) expect([what, comparison.worksAfterMs !== null && comparison.afterMs !== null]).toEqual([what, true])
    // a sentence has words for a person, and none of ours
    for (const sentence of run.troubles.flatMap(({ sentences }) => sentences)) expect(sentence.said).toMatch(/^(no|error): [A-Z"“].*\w+ \w+ \w+/)
  })

  it('a question that is broken at a moment of chance is answered as a whole or not at all', () => {
    expect(run.broken!.breaks).toBe(20)
    expect(run.broken!.wrong, said()).toEqual([])
  })

  it('nobody of another organisation gets an answer, no row stays here, and nothing is left behind', () => {
    expect(run.leaks).toEqual([])
    expect(run.planted).toEqual([])
    expect(run.left, said()).toEqual([])
  })

  it('a platform out of the backup has the same map and the same record, and gives the same answers', () => {
    expect(run.restored.wrong, said()).toEqual([])
    expect(run.restored.tables).toBeGreaterThan(15)
  })
})
