/** Many starts in a short time (RTM-7): whoever sends one gets its answer first, and no run is given twice or forgotten. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { StartsWorld, type TestArea } from './world.ts'

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
}, 60_000)
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
  await area.activate()
})

/** The engine takes nothing until it is let go. */
function held(): () => void {
  const { promise, resolve } = Promise.withResolvers<void>()
  area.program.hold = promise
  return resolve
}
const startMany = (count: number): Promise<string[]> => Promise.all(Array.from({ length: count }, (_, at) => area.started({ order: `B-${at}` })))
const givenIds = () => area.program.given.map(({ scope }) => scope.runId).sort()

test('while many callers wait for their answer, a run begins later, and never by more than a second or so', async () => {
  const { program } = area
  program.openAnswers = 5
  await area.started({ order: 'A-1' })
  expect(program.given).toHaveLength(0)
  program.openAnswers = 4
  await program.keeper.idle()
  expect(program.given).toHaveLength(1)

  program.openAnswers = 1_000
  const from = performance.now()
  await area.started({ order: 'A-2' })
  await program.keeper.idle()
  expect(program.given).toHaveLength(2)
  expect(performance.now() - from).toBeGreaterThanOrEqual(990)
})

test('a round leaves the runs alone that this program is about to give, and another program takes them over', async () => {
  const letGo = held()
  const runs = (await startMany(20)).sort()
  // Longer than a run may wait before somebody else looks after it
  await area.clock.advance(6_000)
  const other = area.newProgram()
  expect(await area.program.keeper.round()).toMatchObject({ given: 0 })
  expect(await other.keeper.round()).toMatchObject({ given: 20 })
  letGo()
  await area.program.keeper.idle()
  expect(givenIds()).toEqual(runs)
})

test('of a very long row only a part waits in memory: the rounds find the others in the database, and each is given once', async () => {
  const letGo = held()
  const runs = (await startMany(230)).sort()
  letGo()
  await area.program.keeper.idle()
  // 8 with the engine and 200 in the row
  expect(area.program.given).toHaveLength(208)
  await area.clock.advance(6_000)
  expect(await area.program.keeper.round()).toMatchObject({ given: 22 })
  expect(givenIds()).toEqual(runs)
  expect(await area.program.keeper.round()).toMatchObject({ given: 0 })
})
