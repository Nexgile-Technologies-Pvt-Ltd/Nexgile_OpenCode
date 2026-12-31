/**
 * The walk with many at once (LST-4, #2404) in about five minutes: a fiftieth of the load, and some of the troubles. It asks whether both sides say the
 * same afterwards, whether an answer held the words of another organisation, and whether each limit spoke in a sentence. How much the product carries
 * depends on what else the machine does, so that is asked by `bun run load:run --scenario C1`, alone on a machine. The database, the object storage and
 * the alarms are containers, so it needs Docker.
 */
import { beforeAll, describe, expect, it } from 'bun:test'
import { hasDocker } from '../agents/container.ts'
import type { TroubleId } from './troubles.ts'
import { walk, type CoworkRun } from './walk.ts'
import { sizeAt } from './world.ts'

const MINUTE = 60_000
const SOME: ReadonlyArray<readonly TroubleId[]> = [['hour'], ['database'], ['clock'], ['api', 'git']]

describe.skipIf(!(await hasDocker()))('Cowork with many at once', () => {
  let run: CoworkRun
  const lines: string[] = []
  beforeAll(async () => {
    run = await walk({ size: sizeAt(0.02), quietMs: 30_000, troubles: SOME, log: line => lines.push(line) })
  }, 20 * MINUTE)

  it('without trouble everything is answered, and both sides say the same', () => {
    const { quiet } = run
    // the walk is a walk: each part did something
    expect(quiet.requests).toBeGreaterThan(100)
    expect(quiet.comparison.looked.messages).toBeGreaterThan(20)
    expect(quiet.comparison.looked.threads).toBeGreaterThan(5)
    expect(quiet.failures, lines.join('\n')).toEqual([])
    expect(quiet.comparison.differences).toEqual([])
  })

  it('after each trouble both sides say the same within five minutes, and nothing hangs', () => {
    expect(run.troubles.map(({ ids }) => ids)).toEqual(SOME.map(ids => [...ids]))
    expect(run.troubles.flatMap(({ what, comparison }) => comparison.differences.map(one => ({ after: what, ...one }))), lines.join('\n')).toEqual([])
    expect(run.troubles.every(({ comparison }) => comparison.afterMs !== null)).toBe(true)
    expect(run.hungAt).toEqual([])
    expect(run.givenUp).toEqual([])
  })

  it('no answer holds the words of another organisation, and each limit speaks in a sentence', () => {
    expect(run.answersRead).toBeGreaterThan(500)
    expect(run.leaks).toEqual([])
    expect(run.wordless).toEqual([])
  })

  it('every alarm can be worked out', () => {
    expect(run.brokenAlarms).toEqual([])
  })
})
