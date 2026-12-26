/** Large values come in a few at a time (#1650). */
import { afterEach, describe, expect, test } from 'bun:test'
import { valueIn } from '../../connectors/http/answer.ts'
import { AtOnce, LARGE_BYTES, NoRoom, onlyReads, roomForLarge, waitForRoom } from '../large.ts'
import { asStep, Attempt } from '../step-at-work.ts'
import { Values } from '../values.ts'

const settled = () => Bun.sleep(1)

describe('so many at the same time', () => {
  test('the others come in the order in which they asked, one for each that ends', async () => {
    const few = new AtOnce(2)
    const [inside, ends] = [[] as number[], new Map<number, () => void>()]
    for (let index = 0; index < 5; index++) void few.turn().then((end) => (inside.push(index), ends.set(index, end)))
    await settled()
    expect(inside).toEqual([0, 1])
    expect(few.now()).toBeNull()
    ends.get(1)!()
    // a second call lets nobody in, and nobody comes before those in the line
    ends.get(1)!()
    expect(few.now()).toBeNull()
    await settled()
    expect(inside).toEqual([0, 1, 2])
    for (const index of [0, 2]) ends.get(index)!()
    await settled()
    expect(inside).toEqual([0, 1, 2, 3, 4])
    for (const index of [3, 4]) ends.get(index)!()
    // it is empty again
    expect([few.now(), few.now(), few.now()].map((end) => end !== null)).toEqual([true, true, false])
  })
})

const attempts: Attempt[] = []
afterEach(() => {
  for (const attempt of attempts.splice(0)) attempt.end()
})
const begin = () => {
  const attempt = new Attempt()
  attempts.push(attempt)
  return attempt
}
/** What a step does that reads an answer of so many bytes: `read`, or the name of the error. `sent`: how much came over the network. */
async function reads(bytes: number, attempt = begin(), isOnlyRead = true): Promise<{ said: string; sent: number }> {
  const chunk = new Uint8Array(100_000).fill(32)
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= bytes) {
        controller.enqueue(new TextEncoder().encode('7'))
        return controller.close()
      }
      sent += chunk.length
      controller.enqueue(chunk)
    },
  }, { highWaterMark: 0 })
  const said = await asStep({ runId: 'r', key: 'k' }, async () => {
    if (isOnlyRead) onlyReads()
    return (await valueIn(new Response(body), 'Shop')).value === 7 ? 'read' : 'wrong'
  }, attempt).catch((err: Error) => err.constructor.name)
  return { said, sent }
}
const LARGE = 3 * LARGE_BYTES

describe('large answers of business systems', () => {
  test('three at the same time; the next step reads no more than it takes to know that its answer is large', async () => {
    for (let index = 0; index < 3; index++) expect((await reads(LARGE)).said).toBe('read')
    const { said, sent } = await reads(LARGE)
    expect(said).toBe('NoRoom')
    expect(sent).toBeLessThan(LARGE_BYTES + 300_000)
    // nearly all answers are small, and none of them is held up
    expect((await reads(LARGE_BYTES - 100_000)).said).toBe('read')
  })

  test('its next attempt has room as soon as the result of another one is kept, in the order of the line', async () => {
    const inside = [begin(), begin(), begin()]
    for (const attempt of inside) await reads(LARGE, attempt)
    const next = [begin(), begin()]
    const came: number[] = []
    next.forEach((attempt, index) => void waitForRoom(attempt).then(() => came.push(index)))
    await settled()
    expect(came).toEqual([])
    inside[1]!.end()
    await settled()
    expect(came).toEqual([0])
    expect((await reads(LARGE, next[0])).said).toBe('read')
    expect((await reads(LARGE)).said).toBe('NoRoom')
    next[0]!.end()
    await settled()
    expect(came).toEqual([0, 1])
  })

  test('a step that reads many of them has one place for all', async () => {
    const one = begin()
    for (let index = 0; index < 4; index++) expect((await reads(LARGE, one)).said).toBe('read')
    for (let index = 0; index < 2; index++) expect((await reads(LARGE)).said).toBe('read')
    expect((await reads(LARGE)).said).toBe('NoRoom')
  })

  test('the time of a step was over while it stood in the line: it takes no place away', async () => {
    const inside = [begin(), begin(), begin()]
    for (const attempt of inside) await reads(LARGE, attempt)
    const late = begin()
    const turn = waitForRoom(late)
    late.end()
    for (const attempt of inside) attempt.end()
    await turn
    for (let index = 0; index < 3; index++) expect((await reads(LARGE)).said).toBe('read')
  })

  test('a step that changes something, and whoever works for no step, never has to come again', async () => {
    for (let index = 0; index < 3; index++) await reads(LARGE)
    expect((await reads(LARGE, begin(), false)).said).toBe('read')
    expect(() => roomForLarge()).not.toThrow()
    onlyReads()
    expect(() => roomForLarge()).not.toThrow()
    expect(new NoRoom().name).toBe('NotNow')
  })
})

describe('what runs load again', () => {
  /** An object store that is slow, and counts how many ask at the same time. */
  function store() {
    const kept = new Map<string, Uint8Array>()
    const counts = { now: 0, most: 0, breaks: false }
    const objects = {
      put: async (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
      get: async (key: string) => {
        counts.most = Math.max(counts.most, ++counts.now)
        await Bun.sleep(5)
        counts.now--
        if (counts.breaks) throw new Error('It broke.')
        return kept.get(key) ?? null
      },
    } as unknown as ConstructorParameters<typeof Values>[0]
    return { counts, values: new Values(objects, 100, (work) => work()) }
  }

  test('large values come three at a time, and small ones do not wait for them', async () => {
    const { counts, values } = store()
    const large = await Promise.all(Array.from({ length: 9 }, (_, index) => values.keep('r', String(index).repeat(LARGE_BYTES))))
    const small = await Promise.all(Array.from({ length: 9 }, (_, index) => values.keep('r', String(index).repeat(1_000))))
    const load = async (list: typeof large, bytes: number) => expect((await Promise.all(list.map((one) => values.load('r', one)))).map((value) => (value as string) === (value as string)[0]!.repeat(bytes) && (value as string)[0])).toEqual([...'012345678'])
    await load(large, LARGE_BYTES)
    expect(counts.most).toBe(3)
    counts.most = 0
    await load(small, 1_000)
    expect(counts.most).toBe(9)
  })

  test('one that fails gives its place back', async () => {
    const { counts, values } = store()
    const kept = await values.keep('r', 'x'.repeat(LARGE_BYTES))
    counts.breaks = true
    for (let index = 0; index < 5; index++) expect(await values.load('r', kept).then(() => null, (err: Error) => err.message)).toBe('It broke.')
    counts.breaks = false
    expect(await values.load('r', kept)).toHaveLength(LARGE_BYTES)
  })
})
