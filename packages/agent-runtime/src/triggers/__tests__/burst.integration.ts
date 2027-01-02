/** Many starts in a short time (RTM-7): whoever sends one gets its answer first, and no run is given twice or forgotten. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { RunRoom } from '../index.ts'
import { StartsWorld, type TestArea, type TestProgram, workflow } from './world.ts'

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

const ofWorkflows = () => area.program.given.map(({ workflow }) => workflow)

test('a run of another workflow does not wait behind hundreds that came before it, and finds room in the row when it is full', async () => {
  await area.activate({ ...workflow(), ...workflow({ id: 'letters' }) })
  const letGo = held()
  const many = await startMany(230)
  const letters = await Promise.all(['L-1', 'L-2'].map((order) => area.started({ order }, { workflow: 'letters' })))
  letGo()
  await area.program.keeper.idle()
  // 8 were with the engine already, and 200 stood in the row. The letters came after all of them, and have their turns beside them
  expect(ofWorkflows()).toHaveLength(210)
  expect(ofWorkflows().slice(0, 14).filter((name) => name === 'letters')).toHaveLength(2)
  expect(area.program.given.filter((run) => run.workflow === 'letters').map(({ scope }) => scope.runId).sort()).toEqual(letters.sort())
  await area.clock.advance(6_000)
  expect(await area.program.keeper.round()).toMatchObject({ given: 22 })
  expect(givenIds()).toEqual([...many, ...letters].sort())
})

test('a round finds a page of what was left behind in each area, so nobody waits for a thousand of somebody else, and the next one begins at once', async () => {
  area.program.isAway = true
  const many = await startMany(230)
  await area.program.keeper.idle()
  expect(area.program.given).toHaveLength(0)
  area.program.isAway = false
  await area.clock.advance(6_000)
  expect(await area.program.keeper.round()).toMatchObject({ given: 100 })
  // nobody moves the clock, so a pause between the rounds would never be over
  const stop = new AbortController()
  const running = area.program.keeper.run(stop.signal)
  for (const end = performance.now() + 20_000; area.program.given.length < 230 && performance.now() < end; ) await Bun.sleep(10)
  stop.abort()
  await running
  expect(givenIds()).toEqual(many.sort())
})

/** A memory with room for so many runs, until they are over. */
function memoryFor(most: number): { room: RunRoom; of(program: TestProgram): void; over(count: number): void } {
  let program: TestProgram | undefined
  const over = new Set<string>()
  const inside = (): TestProgram['given'] => (program?.given ?? []).filter(({ scope }) => !over.has(scope.runId))
  return {
    room: {
      get freeRoom() {
        return Math.max(0, most - inside().length)
      },
      runsFor: (whom) => inside().filter((run) => whom === `${run.scope.areaId}/${run.workflow}`).length,
    },
    of: (one) => void (program = one),
    over: (count) => inside().slice(0, count).forEach(({ scope }) => over.add(scope.runId)),
  }
}

test('with no room left in the memory, runs wait in the database in their order, and a few of every other workflow begin at once', async () => {
  await area.activate({ ...workflow(), ...workflow({ id: 'letters' }) })
  const memory = memoryFor(30)
  const program = area.newProgram({ room: memory.room })
  memory.of(program)
  const many: string[] = []
  // one after the other, so their order is known
  for (let at = 0; at < 150; at++) {
    await area.clock.advance(1)
    many.push(await area.started({ order: `B-${at}` }, {}, program))
  }
  await program.keeper.idle()
  expect(program.given.map(({ scope }) => scope.runId)).toEqual(many.slice(0, 30))
  expect(await program.keeper.round()).toMatchObject({ given: 0 })
  // not one of these has to wait, and the 21st does
  const letters = []
  for (let at = 0; at < 21; at++) letters.push(await area.started({ order: `L-${at}` }, { workflow: 'letters' }, program))
  await program.keeper.idle()
  expect(program.given.slice(30).map(({ scope }) => scope.runId)).toEqual(letters.slice(0, 20))
  // there is room again, for about 15 of them: as many as every workflow may always have. One that comes now does not overtake those that wait
  memory.over(25)
  const late = await area.started({ order: 'B-late' }, {}, program)
  await program.keeper.idle()
  expect(program.given).toHaveLength(50)
  const { given } = await program.keeper.round()
  expect(given).toBeWithin(15, 24)
  expect(program.given.slice(50).map(({ scope }) => scope.runId).sort()).toEqual(many.slice(30, 30 + given).sort())
  // and in the end everything has begun, once
  for (let rounds = 0; rounds < 20 && program.given.length < 172; rounds++) {
    memory.over(30)
    await program.keeper.round()
  }
  expect(program.given.map(({ scope }) => scope.runId).sort()).toEqual([...many, ...letters, late].sort())
  // nothing waits any more, and the next one begins at once
  memory.over(200)
  await program.keeper.round()
  const next = await area.started({ order: 'B-next' }, {}, program)
  await program.keeper.idle()
  expect(program.given.at(-1)!.scope.runId).toBe(next)
})

test('one that stands in the database behind hundreds without room begins with the next look, and another program takes what waits for longer', async () => {
  await area.activate({ ...workflow(), ...workflow({ id: 'letters' }) })
  const memory = memoryFor(20)
  const program = area.newProgram({ room: memory.room })
  memory.of(program)
  await Promise.all(Array.from({ length: 150 }, (_, at) => area.started({ order: `B-${at}` }, {}, program)))
  await program.keeper.idle()
  expect(program.given).toHaveLength(20)
  // its program stopped before it was given
  await area.clock.advance(1)
  const gone = area.newProgram()
  gone.isAway = true
  const letter = await area.started({ order: 'L-1' }, { workflow: 'letters' }, gone)
  await gone.keeper.idle()
  expect(await program.keeper.round()).toMatchObject({ given: 1 })
  expect(program.given.at(-1)!.scope.runId).toBe(letter)
  const other = area.newProgram()
  await other.keeper.round()
  expect(other.given).toHaveLength(0)
  await area.clock.advance(6_000)
  await other.keeper.round()
  expect(other.given).toHaveLength(100)
  await other.keeper.round()
  expect(other.given).toHaveLength(130)
})

test('one of the few of its workflow begins while hundreds of others wait for their answers', async () => {
  await area.activate({ ...workflow(), ...workflow({ id: 'letters' }) })
  const memory = memoryFor(100)
  const program = area.newProgram({ room: memory.room })
  memory.of(program)
  program.openAnswers = 50
  const many = await Promise.all(Array.from({ length: 40 }, (_, at) => area.started({ order: `B-${at}` }, {}, program)))
  const letter = await area.started({ order: 'L-1' }, { workflow: 'letters' }, program)
  const from = performance.now()
  while (!program.given.some(({ scope }) => scope.runId === letter)) await Bun.sleep(5)
  // the others begin eight at a time, each a second later
  expect(performance.now() - from).toBeLessThan(700)
  expect(program.given.length).toBeLessThan(30)
  program.openAnswers = 0
  await program.keeper.idle()
  expect(program.given.map(({ scope }) => scope.runId).sort()).toEqual([...many, letter].sort())
})
