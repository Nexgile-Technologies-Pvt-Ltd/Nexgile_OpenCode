/** Whose time it is while a file of a call comes in or goes out (FIL-5, #2026). */
import { describe, expect, test } from 'bun:test'
import { Deadline } from '../../connectors/deadline.ts'
import type { SentFile } from '../../contracts/index.ts'
import { OwnTime } from '../own-time.ts'

const ABOUT = { name: 'a.txt', mediaType: 'text/plain' }
const PART = new Uint8Array(10)
/** A system that takes so long for each of its parts. */
async function* parts(ms: number, count = 2): AsyncGenerator<Uint8Array> {
  for (let at = 0; at < count; at++) (await Bun.sleep(ms), yield PART)
}
const near = (ms: number, about: number) => (expect(ms).toBeGreaterThanOrEqual(about - 5), expect(ms).toBeLessThan(about + 60))

describe('the time of our own store', () => {
  test('counts while it begins with a file that comes, takes a part, and ends it, and not while the system is at it', async () => {
    const own = new OwnTime()
    const take = own.taking(async (about, bytes) => {
      await Bun.sleep(40)
      for await (const part of bytes) if (part.length > 0) await Bun.sleep(20)
      await Bun.sleep(40)
      return { ...about, taken: 'one' }
    })
    expect(await take(ABOUT, parts(100), 100)).toEqual({ ...ABOUT, taken: 'one' })
    near(own.heldMs(), 120)
  })
  test('counts while the system waits for the next part of a file that goes out', async () => {
    const own = new OwnTime()
    const file = own.giving({ id: '1', name: 'a', mediaType: null, size: 20, digest: '', read: () => parts(50) } as unknown as SentFile)
    for await (const part of file.read()) if (part.length > 0) await Bun.sleep(80)
    near(own.heldMs(), 100)
    // whoever goes away in the middle leaves no clock behind that runs on
    for await (const part of file.read()) if (part.length > 0) break
    await Bun.sleep(80)
    near(own.heldMs(), 150)
  })
  test('counts once while it is at two files, and goes on while it is at it', async () => {
    const own = new OwnTime()
    const slow = own.taking(async () => (await Bun.sleep(100), { ...ABOUT, taken: 'one' }))
    const both = [slow(ABOUT, parts(0), 1), Bun.sleep(50).then(() => slow(ABOUT, parts(0), 1))]
    await Bun.sleep(70)
    near(own.heldMs(), 70)
    await Promise.all(both)
    near(own.heldMs(), 150)
  })
  test('ends with an error of the store, and has a most', async () => {
    const own = new OwnTime(60)
    await expect(own.taking(async () => { await Bun.sleep(20); throw new Error('away') })(ABOUT, parts(0), 1)).rejects.toThrow('away')
    await Bun.sleep(30)
    near(own.heldMs(), 20)
    await own.taking(async () => (await Bun.sleep(90), { why: 'no' }))(ABOUT, parts(0), 1)
    expect(own.heldMs()).toBe(60)
  })
})

describe('the time of a call', () => {
  const over = (deadline: Deadline): Promise<number> => {
    const from = performance.now()
    return new Promise((resolve) => deadline.signal.addEventListener('abort', () => resolve(performance.now() - from)))
  }
  test('is as long as it says', async () => near(await over(new Deadline(60)), 60))
  test('is so much longer as our own store has held the call up, also when that is known only at the end', async () => {
    const own = new OwnTime()
    const took = over(new Deadline(80, undefined, own.heldMs))
    await own.taking(async () => (await Bun.sleep(200), { why: 'no' }))(ABOUT, parts(0), 1)
    const ms = await took
    expect(ms).toBeGreaterThan(270)
    expect(ms).toBeLessThan(480)
  })
  test('ends all the same when the store never comes back', async () => {
    const own = new OwnTime(100)
    void own.taking(() => new Promise(() => {}))(ABOUT, parts(0), 1)
    const ms = await over(new Deadline(50, undefined, own.heldMs))
    expect(ms).toBeGreaterThan(140)
    expect(ms).toBeLessThan(400)
  })
})
