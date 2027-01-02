/** Whoever waits for one of the places of a person looks again when one is free, and not when the clock says so. */
import { expect, test } from 'bun:test'
import { placeIsFree, placeOf, untilPlace, waitingFor } from '../person-places.ts'

/** Places as the record has them: a look takes a moment, as the database does. */
function placesOf(places: number) {
  let [running, looks, most] = [0, 0, 0]
  const look = async (): Promise<'full' | null> => {
    looks++
    const isFull = running >= places
    if (!isFull) most = Math.max(most, ++running)
    await Bun.sleep(1)
    return isFull ? 'full' : null
  }
  return { look, end: (place: string) => { running--; placeIsFree(place) }, now: () => ({ running, looks, most }) }
}
const A_LONG_TIME = 60_000

test('thirty short ones get their places one after the other, and never more than three at once', async () => {
  const [place, places] = ['source one', placesOf(3)]
  const from = performance.now()
  await Promise.all(Array.from({ length: 30 }, async () => {
    await untilPlace(place, places.look, A_LONG_TIME)
    await Bun.sleep(2)
    places.end(place)
  }))
  expect(places.now()).toMatchObject({ running: 0, most: 3 })
  // each that waits is called once or a few times, and not all of them at each end
  expect(places.now().looks).toBeLessThan(120)
  expect(performance.now() - from).toBeLessThan(5_000)
  expect(waitingFor(place)).toBe(0)
})

test('the first that waits is the first that is called', async () => {
  const [place, places, came] = ['source two', placesOf(1), [] as number[]]
  await untilPlace(place, places.look, A_LONG_TIME)
  const all = [1, 2, 3, 4].map(async (one) => { await untilPlace(place, places.look, A_LONG_TIME); came.push(one); places.end(place) })
  await Bun.sleep(20)
  expect([came, waitingFor(place)]).toEqual([[], 4])
  places.end(place)
  await Promise.all(all)
  expect(came).toEqual([1, 2, 3, 4])
})

test('a place that becomes free while somebody looks is not missed', async () => {
  let isFree = false
  const looked: boolean[] = []
  const got = untilPlace('source three', async () => {
    const found = isFree
    looked.push(found)
    // it ends after the record was read, and before the answer is here
    if (!found) { isFree = true; placeIsFree('source three') }
    await Bun.sleep(1)
    return found ? 'mine' : 'full'
  }, A_LONG_TIME)
  expect(await Promise.race([got, Bun.sleep(5_000)])).toBe('mine')
  expect(looked).toEqual([false, true])
})

test('a call that somebody does not need goes to the next one', async () => {
  const place = 'source four'
  const { promise: slow, resolve: isThrough } = Promise.withResolvers<void>()
  // this one is the first in the line, and finds a place without being called
  const first = untilPlace(place, async () => { await slow; return 'found' }, A_LONG_TIME)
  let looks = 0
  const second = untilPlace(place, async () => (looks++ === 0 ? 'full' : 'mine'), A_LONG_TIME)
  await Bun.sleep(5)
  placeIsFree(place)
  await Bun.sleep(5)
  expect(looks).toBe(1)
  isThrough()
  expect(await Promise.race([Promise.all([first, second]), Bun.sleep(5_000)])).toEqual(['found', 'mine'])
  expect(waitingFor(place)).toBe(0)
})

test('whoever may not ask any more leaves the line', async () => {
  let looks = 0
  const refused = untilPlace('source six', async () => { if (looks++ > 0) throw new Error('not any more'); return 'full' }, 5)
  expect(await refused.catch((error: Error) => error.message)).toBe('not any more')
  expect(waitingFor('source six')).toBe(0)
})

test('what ends in another copy of the service is found by the clock', async () => {
  let isFull = true
  const got = untilPlace('source five', async () => (isFull ? 'full' : 'mine'), 20)
  setTimeout(() => { isFull = false }, 50)
  expect(await Promise.race([got, Bun.sleep(5_000)])).toBe('mine')
})

test('the line of one person at one source is not the one of another', async () => {
  expect(new Set([placeOf('a', 'b'), placeOf('a', 'c'), placeOf('b', 'b')]).size).toBe(3)
  let looks = 0
  const waits = untilPlace(placeOf('a', 'b'), async () => (looks++ === 0 ? 'full' : 'mine'), A_LONG_TIME)
  await Bun.sleep(5)
  placeIsFree(placeOf('a', 'c'))
  await Bun.sleep(5)
  expect([looks, waitingFor(placeOf('a', 'b'))]).toEqual([1, 1])
  placeIsFree(placeOf('a', 'b'))
  expect(await waits).toBe('mine')
})
