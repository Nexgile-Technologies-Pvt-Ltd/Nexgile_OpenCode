/** Work in the background looks at each area from time to time, and at once only at the one in which something is new (REM-3, #2167). */
import { describe, expect, test } from 'bun:test'
import { AreaRounds, systemClock } from '../index.ts'

const EVERY_MS = 150
async function rounds(areas: string[], work?: (area: string) => Promise<void>) {
  const all = new AreaRounds()
  const seen: string[] = []
  const over = new AbortController()
  const working = all.run({ clock: systemClock, everyMs: EVERY_MS, areas: () => areas }, async (area) => {
    seen.push(area)
    await work?.(area)
  }, over.signal)
  await Bun.sleep(0)
  return { all, seen, take: () => seen.splice(0), async end() {
    over.abort()
    await working
  } }
}

describe('a look over the areas', () => {
  test('begins with all of them, then takes the one that has rung, and all of them again when the time is over', async () => {
    const one = await rounds(['finance', 'sales', 'legal'])
    expect(one.take()).toEqual(['finance', 'sales', 'legal'])
    one.all.ring('sales')
    await Bun.sleep(5)
    expect(one.take()).toEqual(['sales'])
    one.all.ring()
    await Bun.sleep(5)
    expect(one.take()).toEqual(['finance', 'sales', 'legal'])
    await Bun.sleep(EVERY_MS + 80)
    expect(one.take()).toEqual(['finance', 'sales', 'legal'])
    one.all.ring('elsewhere')
    await Bun.sleep(5)
    expect(one.take()).toEqual([])
    await one.end()
  })

  test('an area that rings all the time does not put off the others', async () => {
    const one = await rounds(['finance', 'sales'])
    one.take()
    for (const until = Date.now() + 3 * EVERY_MS; Date.now() < until; await Bun.sleep(5)) one.all.ring('finance')
    expect(one.seen.filter((area) => area === 'sales').length).toBeGreaterThanOrEqual(2)
    await one.end()
  })

  test('what rings while its area is at work is looked at once more, and nobody works twice at the same time', async () => {
    let [now, most] = [0, 0]
    const one = await rounds(['finance'], async () => {
      most = Math.max(most, ++now)
      await Bun.sleep(20)
      now--
    })
    for (let n = 0; n < 5; n++) one.all.ring('finance')
    await Bun.sleep(10)
    one.all.ring('finance')
    await Bun.sleep(60)
    expect(one.seen).toHaveLength(2)
    expect(most).toBe(1)
    await one.end()
  })

  test('the end waits for what is under way, and nothing begins after it', async () => {
    let isDone = false
    const one = await rounds(['finance'], async () => {
      await Bun.sleep(30)
      isDone = true
    })
    one.all.ring('finance')
    await one.end()
    expect(isDone).toBe(true)
    expect(one.seen).toHaveLength(1)
  })
})
