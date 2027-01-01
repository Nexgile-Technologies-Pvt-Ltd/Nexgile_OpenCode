/** Starts that wait in line, and runs that the engine has not heard of yet (RTM-7). The test moves the clock. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { listLines, listRuns } from '../../store/index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

const HOUR_MS = 3_600_000

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
})
// A keeper looks after every area, so nothing of one test may wait for the next one
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
})

const limited = (limit: string) => workflow({ triggers: `- { id: from-shop, kind: api, limit: ${limit} }\n  - { id: by-hand, kind: manual }` })
/** Starts `count` cases, the first one first. */
async function startMany(count: number, name = 'A'): Promise<string[]> {
  const runs: string[] = []
  for (let i = 0; i < count; i++) {
    runs.push(await area.started({ order: `${name}-${i}` }))
    await area.clock.advance(1)
  }
  return runs
}
const givenTo = ({ given }: TestProgram): string[] => given.map(({ scope }) => scope.runId)
const waiting = async (): Promise<number> => (await area.inArea(listLines)).reduce((sum, line) => sum + line.waiting, 0)

describe('a limit of runs at the same time', () => {
  test('lets as many in, the oldest first, and the next one when a run is over', async () => {
    await area.activate(limited('{ at_once: 2 }'))
    const runs = await startMany(5)
    expect(area.program.given).toEqual([])
    expect(await area.program.keeper.round()).toEqual({ letIn: 2, given: 2, waiting: 3 })
    expect(givenTo(area.program)).toEqual(runs.slice(0, 2))
    // The others are visible in the list of runs
    expect((await area.inArea((tx) => listRuns(tx, { states: ['queued'] }))).map(({ id }) => id).reverse()).toEqual(runs)
    await area.pass(60_000)
    expect(givenTo(area.program)).toEqual(runs.slice(0, 2))
    await area.end(runs[1]!, 'failed')
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs.slice(0, 3))
    for (const run of [runs[0]!, runs[2]!]) await area.end(run)
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs)
    expect(await waiting()).toBe(0)
  })

  test('holds with four programs that look at the same time', async () => {
    await area.activate(limited('{ at_once: 3 }'))
    const runs = await startMany(12)
    const programs = [area.program, ...Array.from({ length: 3 }, () => area.newProgram())]
    const open = new Set<string>()
    for (let left = runs.length; left > 0; left -= 3) {
      await Promise.all(programs.flatMap(({ keeper }) => [keeper.round(), keeper.round()]))
      const now = programs.flatMap(givenTo).filter((run) => !open.has(run))
      expect(now).toHaveLength(3)
      for (const run of now) {
        open.add(run)
        await area.end(run)
      }
    }
    expect([...open].sort()).toEqual([...runs].sort())
  })

  test('belongs to one start: a person is not held up by the line of the shop', async () => {
    await area.activate(limited('{ at_once: 1 }'))
    await startMany(3)
    const runId = await area.started({ order: 'B-1' }, { by: { kind: 'person', id: 'mia' } })
    await area.program.keeper.idle()
    expect(givenTo(area.program)).toEqual([runId])
  })

  test('a run that a person canceled in the line leaves it, and takes no place', async () => {
    await area.activate(limited('{ at_once: 1 }'))
    const runs = await startMany(3)
    await area.end(runs[0]!, 'canceled')
    await area.pass(2000)
    expect(givenTo(area.program)).toEqual([runs[1]!])
    await area.end(runs[1]!)
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs.slice(1))
    expect(await waiting()).toBe(0)
  })

  test('a new release brings another limit for those who wait, or none', async () => {
    const first = await area.activate(limited('{ at_once: 1 }'))
    const runs = await startMany(6)
    await area.pass(1000)
    expect(area.program.given).toHaveLength(1)
    await area.activate(limited('{ at_once: 4 }'))
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs.slice(0, 4))
    await area.activate(workflow())
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs)
    // What was accepted stays with the release that was active then
    expect((await area.run(runs[5]!)).releaseId).toBe(first)
  })

  test('of a start that is gone holds nobody: what was accepted goes on', async () => {
    const releaseId = await area.activate(limited('{ at_once: 1 }'))
    const runs = await startMany(3)
    await area.retire(releaseId)
    await area.pass(1000)
    expect(givenTo(area.program)).toEqual(runs)
  })
})

test('a limit of starts in an hour: the next one begins when the first is an hour old', async () => {
  await area.activate(limited('{ per_hour: 2 }'))
  const runs = await startMany(2)
  await area.pass(1000)
  const letIn = area.clock.now().getTime()
  await area.clock.advance(HOUR_MS / 2)
  runs.push(...(await startMany(3, 'B')))
  for (const run of runs.slice(0, 2)) await area.end(run)
  await area.clock.jump(new Date(letIn + HOUR_MS - 1000))
  await area.program.keeper.round()
  expect(givenTo(area.program)).toEqual(runs.slice(0, 2))
  await area.pass(1000)
  expect(givenTo(area.program)).toEqual(runs.slice(0, 4))
  await area.pass(5000)
  expect(area.program.given).toHaveLength(4)
})

test('both limits hold together', async () => {
  await area.activate(limited('{ at_once: 2, per_hour: 3 }'))
  const runs = await startMany(6)
  await area.pass(1000)
  for (const run of runs.slice(0, 2)) await area.end(run)
  await area.pass(5000)
  expect(givenTo(area.program)).toEqual(runs.slice(0, 3))
  await area.clock.advance(HOUR_MS)
  await area.program.keeper.round()
  expect(givenTo(area.program)).toEqual(runs.slice(0, 4))
})

describe('a run whose time is over in the line', () => {
  /** What the engine does with it: it looks at the time before the first step. */
  const engineEnds = async () => {
    for (const { scope } of area.program.given) {
      const { state, deadlineAt } = await area.run(scope.runId)
      if (state === 'queued' && deadlineAt! <= area.clock.now()) await area.end(scope.runId, 'overdue')
    }
  }

  test('begins only to end, and takes no place of the hour: those behind it begin as if it had never been there', async () => {
    area.isForTests = true
    await area.activate(limited('{ per_hour: 2 }'))
    const old = await startMany(8)
    await area.program.keeper.round()
    expect(givenTo(area.program)).toEqual(old.slice(0, 2))
    // A day in which no program looked. The time of each run is one day
    await area.clock.advance(24 * HOUR_MS)
    const fresh = await startMany(3, 'B')
    await area.program.keeper.round()
    await engineEnds()
    expect(givenTo(area.program).sort()).toEqual([...old, ...fresh.slice(0, 2)].sort())
    expect(await Promise.all([...old.slice(2), ...fresh].map(async (run) => (await area.run(run)).state))).toEqual([...Array(6).fill('overdue'), ...Array(3).fill('queued')])
    // The hour counts those that began, and not those that only ended
    await area.pass(5000)
    expect(await waiting()).toBe(1)
    await area.clock.advance(HOUR_MS)
    await area.program.keeper.round()
    expect(await waiting()).toBe(0)
  })

  test('does not wait for a place either, and holds none while its last steps go on', async () => {
    area.isForTests = true
    await area.activate(limited('{ at_once: 1 }'))
    const [first, late] = await startMany(2) as [string, string]
    await area.program.keeper.round()
    await area.clock.advance(23 * HOUR_MS)
    const next = await area.started({ order: 'B-1' })
    await area.clock.advance(HOUR_MS)
    await area.program.keeper.round()
    // The first one is still open, for example because its last steps wait for a person
    expect(givenTo(area.program)).toEqual([first, late])
    await area.end(first, 'overdue')
    await area.program.keeper.round()
    expect(givenTo(area.program)).toEqual([first, late, next])
  })
})

describe('a run that the engine has not heard of', () => {
  test('is found when its process stopped after the answer, by another program and once', async () => {
    await area.activate()
    // The process ends before it gives the run to its engine
    area.program.isAway = true
    const runs = await startMany(250)
    await area.program.keeper.idle()
    expect(area.program.given).toEqual([])
    const other = area.newProgram({ isNewProcess: true })
    await other.keeper.round()
    // It may still be on its way
    expect(givenTo(other)).toEqual([])
    await area.clock.advance(5000)
    // a page in each round, so that the other areas have their turns in between
    for (const given of [100, 100, 50]) expect(await other.keeper.round()).toMatchObject({ given })
    expect(givenTo(other).sort()).toEqual([...runs].sort())
    await area.pass(3000, other)
    expect(other.given).toHaveLength(250)
  })

  test('gets it when the engine is back, and one bad area does not hold up another', async () => {
    const second = await world.area(area.clock)
    await area.activate()
    await second.activate()
    area.program.isAway = true
    const runId = await area.started({ order: 'A-1' })
    second.program.isAway = true
    const other = await second.started({ order: 'A-1' })
    second.program.isAway = false
    await area.pass(10_000)
    expect(area.program.given).toEqual([])
    expect(area.program.warnings.length).toBeGreaterThan(2)
    expect(area.program.warnings.every((line) => !line.includes('away'))).toBe(true)
    await second.pass(1000)
    expect(givenTo(second.program)).toEqual([other])
    // One program looks after all areas
    expect(second.program.elsewhere.map(({ scope }) => scope.runId)).toContain(runId)
  })

  test('is canceled there when somebody canceled it in the meantime', async () => {
    await area.activate()
    area.program.isAway = true
    const runId = await area.started({ order: 'A-1' })
    await area.program.keeper.idle()
    await area.end(runId, 'canceled')
    area.program.isAway = false
    await area.pass(6000)
    expect((await area.run(runId)).state).toBe('canceled')
    expect(area.program.canceled).toEqual([runId])
  })

  test('ends with a reason when its input is not in the object store any more', async () => {
    await area.activate()
    area.program.isAway = true
    const runs = [await area.started({ order: 'A-1', note: 'x'.repeat(90_000) }), await area.started({ order: 'A-2' })]
    await world.t.store.objects.deleteUnder(`${area.id}/runs/${runs[0]}/`)
    area.program.isAway = false
    await area.pass(8000)
    expect(await area.run(runs[0]!)).toMatchObject({ state: 'canceled', error: { message: 'Its input is not in the object store any more.' } })
    expect(givenTo(area.program)).toEqual([runs[1]!])
    expect(area.program.warnings.filter((line) => line.includes('value_lost'))).toHaveLength(1)
  })
})

test('the keeper works by itself: it wakes when somebody waits, and looks again when a run is over', async () => {
  await area.activate(limited('{ at_once: 1 }'))
  const over = new AbortController()
  const done = area.program.keeper.run(over.signal)
  const until = async (count: number) => {
    for (let tries = 0; area.program.given.length < count; tries++) {
      if (tries > 500) throw new Error('The run did not begin')
      await Bun.sleep(5)
    }
  }
  const runs = await startMany(2)
  await until(1)
  await area.end(runs[0]!)
  // The next look is due after 200 ms of the clock
  for (let i = 0; i < 300 && area.program.given.length < 2; i++) {
    await area.clock.advance(20)
    await Bun.sleep(2)
  }
  expect(givenTo(area.program)).toEqual(runs)
  over.abort()
  await done
})
