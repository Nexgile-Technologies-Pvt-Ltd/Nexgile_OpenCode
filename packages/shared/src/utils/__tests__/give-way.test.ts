import { beforeEach, describe, expect, it } from 'bun:test'
import { forgetWhoWaits, giveWay, someoneWaits } from '../give-way.ts'

/** How long one pause of the work takes. */
const pause = async (mostMs?: number): Promise<number> => {
  const from = performance.now()
  await giveWay(mostMs)
  return performance.now() - from
}
/** Work that rested goes on for as long: no test may find it in that time. */
const rested = () => Bun.sleep(400)

beforeEach(forgetWhoWaits)

describe('work gives way to whoever waits for an answer', () => {
  it('goes on at once while nobody waits', async () => {
    expect(await pause()).toBeLessThan(50)
    someoneWaits()()
    expect(await pause()).toBeLessThan(50)
  })

  it('rests until the last one who waits has the answer, every piece of work at once', async () => {
    const [first, second] = [someoneWaits(), someoneWaits()]
    setTimeout(first, 60)
    setTimeout(second, 150)
    for (const ms of await Promise.all([pause(), pause()])) expect(ms).toBeWithin(140, 400)
    // said twice, it is over once
    first()
    second()
  })

  it('waits for nobody for ever, who never says that it is over, and holds no work for ever', async () => {
    someoneWaits(100)
    expect(await pause()).toBeWithin(90, 350)
    await rested()
    someoneWaits()
    expect(await pause(100)).toBeWithin(90, 350)
  })

  it('goes on for as long as it rested, also when the next one waits by then', async () => {
    const first = someoneWaits()
    setTimeout(first, 200)
    expect(await pause()).toBeWithin(190, 400)
    const next = someoneWaits()
    expect(await pause()).toBeLessThan(50)
    await rested()
    setTimeout(next, 60)
    expect(await pause()).toBeWithin(50, 350)
  })
})
