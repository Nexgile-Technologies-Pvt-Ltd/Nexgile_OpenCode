import { expect, test } from 'bun:test'
import type { Clock } from '../../contracts/index.ts'
import { SAME_TIME_MS, SharedClock } from '../shared.ts'

const MINUTE = 60_000
const machine = (at: number): Clock & { waits: number[] } => {
  const waits: number[] = []
  return { waits, now: () => new Date(at), waitUntil: async (time) => void waits.push(time.getTime()) }
}
const START = Date.UTC(2027, 0, 4, 9)

for (const [words, difference] of [['behind', 6 * MINUTE], ['ahead', -6 * MINUTE]] as const)
  test(`a machine whose clock is ${words}: it has the shared time, and its waits end at the right moment`, async () => {
    const clock = machine(START)
    const changes: number[] = []
    const shared = new SharedClock({ clock, timeOf: async () => new Date(START + difference), onChange: (ms) => changes.push(ms) })
    expect(shared.now().getTime()).toBe(START)
    await shared.measure()
    await shared.measure()
    expect(Math.abs(shared.now().getTime() - START - difference)).toBeLessThan(100)
    expect(changes).toHaveLength(1)
    await shared.waitUntil(new Date(shared.now().getTime() + MINUTE))
    expect(clock.waits).toEqual([START + MINUTE])
  })

test('a small difference is none, and one beside the border does not go to and fro', async () => {
  let difference = SAME_TIME_MS - 100
  const changes: number[] = []
  const shared = new SharedClock({ clock: machine(START), timeOf: async () => new Date(START + difference), onChange: (ms) => changes.push(ms) })
  await shared.measure()
  expect(shared.now().getTime()).toBe(START)
  for (const next of [SAME_TIME_MS + 200, SAME_TIME_MS - 200, SAME_TIME_MS + 200]) {
    difference = next
    await shared.measure()
  }
  expect(changes).toHaveLength(1)
  difference = 0
  await shared.measure()
  expect([changes.at(-1), shared.now().getTime()]).toEqual([0, START])
})

test('whoever does not answer, or too slowly, changes nothing', async () => {
  let answer = async () => new Date(START + 6 * MINUTE)
  const shared = new SharedClock({ clock: machine(START), timeOf: () => answer() })
  await shared.measure()
  const before = shared.now().getTime()
  answer = async () => {
    throw new Error('The database is away')
  }
  await expect(shared.measure()).rejects.toThrow('away')
  answer = async () => {
    await Bun.sleep(1_050)
    return new Date(START)
  }
  await shared.measure()
  expect(shared.now().getTime()).toBe(before)
})
