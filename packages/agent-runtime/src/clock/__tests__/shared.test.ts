import { expect, test } from 'bun:test'
import { ClocksFarApart, type ClocksSeen, FAR_APART_MS, SAME_TIME_MS, SharedClock } from '../shared.ts'
import { waitBy } from '../wait.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const START = Date.UTC(2027, 0, 4, 9)

/** A machine and a database whose clocks somebody can set, and the milliseconds that nobody can. `takes`: how long the database needs for its answer. */
function world({ machine = 0, database = 0 } = {}) {
  const w = {
    machine, database, counted: 500, takes: 0,
    told: [] as Array<[seconds: number, wrong: ClocksSeen['wrong']]>,
    passes: (ms: number) => void (w.counted += ms),
    of: (which: 'machine' | 'database') => new Date(START + w.counted - 500 + w[which]),
    /** What the shared time is, from the true one. */
    off: () => w.shared.now().getTime() - START - (w.counted - 500),
    shared: null as unknown as SharedClock,
  }
  const timeOf = async () => {
    const at = w.of('database')
    w.passes(w.takes)
    return at
  }
  w.shared = new SharedClock({ clock: { now: () => w.of('machine') }, timeOf, counted: () => w.counted, onChange: ({ aheadMs, wrong }) => w.told.push([aheadMs / 1000, wrong]) })
  return w
}

test.each([['behind', -6 * MINUTE], ['ahead', 6 * MINUTE]])('a machine whose clock is %s by minutes: it has the time of the database', async (_words, machine) => {
  const w = world({ machine })
  expect(w.off()).toBe(machine)
  await w.shared.measure({ isStart: true })
  for (let n = 0; n < 5; n++) {
    w.passes(MINUTE)
    await w.shared.measure()
    expect(w.off()).toBe(0)
  }
  expect(w.told).toEqual([[-machine / 1000, null]])
})

test('a small difference is none, and one beside the border does not go to and fro', async () => {
  const w = world({ database: SAME_TIME_MS - 100 })
  await w.shared.measure({ isStart: true })
  expect(w.off()).toBe(0)
  for (const next of [SAME_TIME_MS + 200, SAME_TIME_MS - 200, SAME_TIME_MS + 200]) {
    w.database = next
    await w.shared.measure()
  }
  expect(w.told).toHaveLength(1)
  w.database = 0
  await w.shared.measure()
  expect([w.told.at(-1), w.off()]).toEqual([[0, null], 0])
})

test('whoever does not answer, or too slowly, changes nothing', async () => {
  const w = world({ machine: 6 * MINUTE })
  await w.shared.measure({ isStart: true })
  w.machine = 0
  w.takes = 1_100
  await w.shared.measure()
  expect([w.off(), w.told.length]).toEqual([0, 1])
  const away = new SharedClock({ clock: { now: () => w.of('machine') }, timeOf: () => Promise.reject(new Error('The database is away')) })
  await expect(away.measure()).rejects.toThrow('away')
})

test('far apart at the start: nobody can say what time it is, also when the database takes long to say its own', async () => {
  for (const [machine, database] of [[40 * DAY, 0], [-40 * DAY, 0], [0, 40 * DAY], [FAR_APART_MS + 1, 0]] as const)
    for (const takes of [0, 5_000]) {
      const w = world({ machine, database })
      w.takes = takes
      const err = await w.shared.measure({ isStart: true }).catch((err: unknown) => err)
      expect(err).toBeInstanceOf(ClocksFarApart)
      expect(Math.round(((err as ClocksFarApart).seen.machine.getTime() - (err as ClocksFarApart).seen.database.getTime() - machine + database) / 10_000)).toBe(0)
    }
  const near = world({ machine: FAR_APART_MS })
  await near.shared.measure({ isStart: true })
  expect(near.off()).toBe(0)
})

test.each(['machine', 'database'] as const)('the clock of the %s jumps while the program works: its own time goes on, and the log says who jumped', async (which) => {
  for (const far of [40 * DAY, -40 * DAY]) {
    const w = world()
    await w.shared.measure({ isStart: true })
    w[which] = far
    // in the minute before anybody looks, and for days after that
    expect(w.off()).toBe(0)
    for (let n = 0; n < 3; n++) {
      await w.shared.measure()
      w.passes(DAY)
      expect(w.off()).toBe(0)
    }
    const seconds = ((which === 'machine' ? -1 : 1) * far) / 1000
    expect(w.told).toEqual([[seconds, which]])
    w[which] = 0
    await w.shared.measure()
    expect([w.off(), w.told]).toEqual([0, [[seconds, which], [0, null]]])
  }
})

test('a machine that slept: both clocks say what time it is now, and that counts', async () => {
  const w = world({ machine: 5 * MINUTE })
  await w.shared.measure({ isStart: true })
  // nothing is counted while it sleeps
  w.machine += 8 * 60 * MINUTE
  w.database += 8 * 60 * MINUTE
  expect(w.off()).toBe(0)
  await w.shared.measure()
  expect(w.off()).toBe(8 * 60 * MINUTE)
  expect(w.told).toHaveLength(1)
})

test('a jump of the machine is noticed at once: when somebody sets its clock, and when it slept. A clock that drifts does not jump', async () => {
  const w = world({ machine: 5 * MINUTE })
  await w.shared.measure({ isStart: true })
  for (const by of [3_000, -3_000, 40 * DAY, -40 * DAY]) {
    w.passes(MINUTE)
    w.machine += SAME_TIME_MS - 1
    expect([by, w.shared.hasJumped()]).toEqual([by, false])
    await w.shared.measure()
    w.machine += by
    expect([by, w.shared.hasJumped()]).toEqual([by, true])
    // also when the database is away: it is asked again with the next minute, and not all the time
    await w.shared.measure()
    expect([by, w.shared.hasJumped()]).toEqual([by, false])
    w.machine = 5 * MINUTE
    await w.shared.measure()
  }
  const away = new SharedClock({ clock: { now: () => w.of('machine') }, timeOf: () => Promise.reject(new Error('The database is away')), counted: () => w.counted })
  w.machine += 8 * 60 * MINUTE
  expect(away.hasJumped()).toBe(true)
  await expect(away.measure()).rejects.toThrow('away')
  expect(away.hasJumped()).toBe(false)
})

test('whoever waits hears of it when the time was set: what is over ends, and the rest waits on', async () => {
  const w = world()
  await w.shared.measure({ isStart: true })
  const ended: string[] = []
  const stop = new AbortController()
  const wait = (name: string, ms: number) => w.shared.waitUntil(new Date(w.shared.now().getTime() + ms), stop.signal).then(() => ended.push(name), () => ended.push(`${name} was stopped`))
  const waits = [wait('an hour', 60 * MINUTE), wait('eight hours', 8 * 60 * MINUTE), wait('nine hours', 9 * 60 * MINUTE)]
  w.machine = w.database = 8 * 60 * MINUTE
  await Bun.sleep(1)
  expect(ended).toEqual([])
  await w.shared.measure()
  await Promise.all(waits.slice(0, 2))
  expect(ended).toEqual(['an hour', 'eight hours'])
  // set back again, and nothing that has ended is heard of a second time
  w.machine = w.database = 0
  await w.shared.measure()
  stop.abort()
  await waits[2]
  w.machine = w.database = 20 * 60 * MINUTE
  await w.shared.measure()
  await Bun.sleep(1)
  expect(ended).toEqual(['an hour', 'eight hours', 'nine hours was stopped'])
})

test('a wait that has ended is forgotten, also one that was stopped: a program waits thousands of times a day', async () => {
  const waits = new Set<() => void>()
  const stop = new AbortController()
  const ended = [waitBy(Date.now, new Date(Date.now() + 5), undefined, waits), waitBy(Date.now, new Date(Date.now() + DAY), stop.signal, waits).catch(() => {}), waitBy(Date.now, new Date(0), undefined, waits)]
  expect(waits.size).toBe(2)
  stop.abort()
  await Promise.all(ended)
  expect(waits.size).toBe(0)
})

test('a wait ends when the shared time is there, whatever the clock of the machine does', async () => {
  let machine = Date.now()
  const shared = new SharedClock({ clock: { now: () => new Date(machine) }, timeOf: async () => new Date(machine) })
  await shared.measure({ isStart: true })
  const begun = performance.now()
  const until = new Date(shared.now().getTime() + 200)
  const waits = shared.waitUntil(until)
  machine -= 40 * DAY
  await waits
  expect(performance.now() - begun).toBeWithin(195, 1_000)
  expect(shared.now().getTime()).toBeGreaterThanOrEqual(until.getTime())
  await expect(shared.waitUntil(new Date(until.getTime() + DAY), AbortSignal.timeout(20))).rejects.toThrow()
})
