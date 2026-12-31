/** The places of a whole Runtime: how many runs it works on at a time, over all areas (RDY-8). What comes when none is free waits in the database. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { countRunsAtWork } from '../../store/index.ts'
import { RunPlaces } from '../index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

let world: StartsWorld
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
// the count is over every area of the database
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
  await world.sql`update runs set state = 'canceled', ended_at = now() where ended_at is null`
})

const placesOf = (most: number, without: string[] = []): RunPlaces =>
  new RunPlaces({ most, without, count: () => world.t.store.asAdministrator((tx) => countRunsAtWork(tx, without)) })
const everywhere = ({ given, elsewhere }: TestProgram): string[] => [...given, ...elsewhere].map(({ scope }) => scope.runId)
async function startMany(area: TestArea, count: number, program: TestProgram, more: Parameters<TestArea['started']>[1] = {}): Promise<string[]> {
  const runs: string[] = []
  for (let i = 0; i < count; i++) {
    runs.push(await area.started({ order: `A-${i}-${crypto.randomUUID()}` }, more, program))
    await area.clock.advance(1)
  }
  return runs
}

describe('the places of a whole Runtime', () => {
  test('at the limit the next ones wait and begin in their turn, and none is lost', async () => {
    const area = await world.area()
    await area.activate()
    const places = placesOf(3)
    const program = area.newProgram({ places })
    const runs = await startMany(area, 10, program)
    await program.keeper.idle()
    // whoever began first has a place at once only after somebody counted
    expect(everywhere(program)).toEqual([])
    expect(await program.keeper.round()).toEqual({ letIn: 0, given: 3, waiting: 7 })
    expect(everywhere(program)).toEqual(runs.slice(0, 3))
    expect(await program.keeper.round()).toEqual({ letIn: 0, given: 0, waiting: 7 })
    expect(await places.used()).toEqual({ now: 3, most: 3, waiting: 7 })
    // they are there for everybody who looks: accepted, and in line
    expect((await area.run(runs[9]!)).state).toBe('queued')
    for (let over = 0; over < 10; over++) {
      await area.end(runs[over]!)
      await area.pass(1_000, program)
      expect(everywhere(program)).toEqual(runs.slice(0, Math.min(10, over + 4)))
    }
    expect(await places.used()).toEqual({ now: 0, most: 3, waiting: 0 })
  })

  test('with a free place nobody waits for the next round, and a hundred at once are never one too many', async () => {
    const area = await world.area()
    await area.activate()
    const program = area.newProgram({ places: placesOf(20) })
    await program.keeper.round()
    const first = await area.started({ order: 'first' }, {}, program)
    await program.keeper.idle()
    expect(everywhere(program)).toEqual([first])
    const runs = await Promise.all(Array.from({ length: 100 }, (_, i) => area.started({ order: `many-${i}` }, {}, program)))
    await program.keeper.idle()
    expect(everywhere(program)).toHaveLength(20)
    await Promise.all([program.keeper.round(), program.keeper.round()])
    expect(everywhere(program)).toHaveLength(20)
    // whoever comes while others wait stands behind them
    await area.end(first)
    const last = await area.started({ order: 'last' }, {}, program)
    await program.keeper.idle()
    expect(everywhere(program)).not.toContain(last)
    const given = new Set<string>()
    for (let rounds = 0; given.size < 102 && rounds < 30; rounds++) {
      for (const run of everywhere(program)) if (!given.has(run)) {
        given.add(run)
        if (run !== first) await area.end(run)
      }
      await area.pass(1_000, program)
      expect(new Set(everywhere(program)).size - given.size).toBeLessThanOrEqual(20)
    }
    expect([...given].sort()).toEqual([first, last, ...runs].sort())
  })

  test('a run that only waits for a person has no place, and goes on when they answered, also when all places are taken', async () => {
    const area = await world.area()
    await area.activate()
    const places = placesOf(1)
    const program = area.newProgram({ places })
    const [asks, second, third] = await startMany(area, 3, program)
    await program.keeper.round()
    expect(everywhere(program)).toEqual([asks!])
    await world.sql`update runs set state = 'waiting' where id = ${asks!}`
    await area.pass(1_000, program)
    expect(everywhere(program)).toEqual([asks!, second!])
    // the person said yes: two are at work now, and nobody new begins before both are over
    await world.sql`update runs set state = 'running' where id = ${asks!}`
    await area.pass(1_000, program)
    expect(await places.used()).toEqual({ now: 2, most: 2, waiting: 1 })
    await area.end(asks!)
    await area.pass(1_000, program)
    expect(everywhere(program)).toEqual([asks!, second!])
    await area.end(second!)
    await area.pass(1_000, program)
    expect(everywhere(program)).toEqual([asks!, second!, third!])
  })

  test('two areas get their places by turns, so a long line of one does not hold up the other', async () => {
    const [shop, people] = [await world.area(), await world.area()]
    await shop.activate()
    await people.activate()
    const program = shop.newProgram({ places: placesOf(2) })
    const line = await startMany(shop, 50, program)
    const second = people.newProgram({ places: placesOf(0) })
    const one = await people.started({ order: 'one' }, { by: { kind: 'person', id: 'mia' } }, second)
    await program.keeper.round()
    expect(everywhere(program).sort()).toEqual([line[0]!, one].sort())
  })

  test('the runs of an area without places neither wait for one nor take one', async () => {
    const [shop, check] = [await world.area(), await world.area()]
    await shop.activate()
    await check.activate()
    const places = placesOf(1, [check.id])
    const program = shop.newProgram({ places })
    const runs = await startMany(shop, 2, program)
    const own = check.newProgram({ places })
    await program.keeper.round()
    const looks = await startMany(check, 3, own)
    await own.keeper.idle()
    expect(everywhere(own)).toEqual(looks)
    expect(everywhere(program)).toEqual([runs[0]!])
    expect(await places.used()).toEqual({ now: 1, most: 1, waiting: 1 })
  })

  test('one that was canceled in the line, or whose time was over there, begins only to end', async () => {
    const area = await world.area()
    await area.activate()
    const program = area.newProgram({ places: placesOf(1) })
    const runs = await startMany(area, 4, program)
    await program.keeper.round()
    await area.end(runs[1]!, 'canceled')
    await world.sql`update runs set deadline_at = ${area.clock.now()} where id = ${runs[2]!}`
    await program.keeper.round()
    expect(everywhere(program)).toEqual([runs[0]!, runs[1]!, runs[2]!])
    // the engine hears that nobody wants the one that was canceled
    expect(program.canceled).toEqual([runs[1]!])
  })

  test('a new program goes on with the line, and counts what is at work', async () => {
    const area = await world.area()
    await area.activate()
    const before = area.newProgram({ places: placesOf(2) })
    const runs = await startMany(area, 5, before)
    await before.keeper.round()
    const after = area.newProgram({ places: placesOf(2) })
    await after.keeper.round()
    expect(everywhere(after)).toEqual([])
    await area.end(runs[0]!)
    await after.keeper.round()
    expect(everywhere(after)).toEqual([runs[2]!])
  })

  test('an engine that is away gives the place back, and the run comes in the next round', async () => {
    const area = await world.area()
    await area.activate()
    const places = placesOf(1)
    const program = area.newProgram({ places })
    const runs = await startMany(area, 2, program)
    program.isAway = true
    await program.keeper.round()
    expect(everywhere(program)).toEqual([])
    program.isAway = false
    await program.keeper.round()
    expect(everywhere(program)).toEqual([runs[0]!])
    expect(await places.used()).toEqual({ now: 1, most: 1, waiting: 1 })
  })

  test('the limit of a start holds beside them', async () => {
    const area = await world.area()
    await area.activate(workflow({ triggers: '- { id: from-shop, kind: api, limit: { at_once: 1 } }\n  - { id: by-hand, kind: manual }' }))
    const program = area.newProgram({ places: placesOf(2) })
    const byShop = await startMany(area, 3, program)
    const byHand = await area.started({ order: 'hand' }, { by: { kind: 'person', id: 'mia' } }, program)
    await program.keeper.round()
    await program.keeper.round()
    expect(everywhere(program).sort()).toEqual([byShop[0]!, byHand].sort())
  })

  test('without a limit of the whole everything is as before', async () => {
    const area = await world.area()
    await area.activate()
    const runs = await startMany(area, 30, area.program)
    await area.program.keeper.idle()
    expect(everywhere(area.program).sort()).toEqual([...runs].sort())
  })
})
