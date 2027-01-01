/** Long work in pieces: it gives what it gave in one piece, everything else goes on meanwhile, and it ends when nobody waits for it any more. */
import { describe, expect, test } from 'bun:test'
import { longestStop } from '../../testing/standstill.ts'
import { atOnce, inTurns, Turns, workFor } from '../index.ts'

/** Work of `pieces` milliseconds. */
function* work(pieces: number): Generator<void, string> {
  for (let i = 0; i < pieces; i++) {
    const until = performance.now() + 1
    while (performance.now() < until);
    yield
  }
  return `after ${pieces}`
}

describe('work in turns', () => {
  test('gives the same as at once, and everything else goes on', async () => {
    const answers: string[] = []
    const stopped = await longestStop(async () => answers.push(await inTurns(work(300), new Turns())))
    expect(answers).toEqual([atOnce(work(300))])
    expect(stopped).toBeLessThan(150)
  })

  /** Notes its name after each piece. */
  const pieces = (order: string[], name: string, many: number) => inTurns((function* () {
    for (let i = 0; i < many; i++) {
      atOnce(work(12))
      order.push(name)
      yield
    }
  })(), new Turns())

  test('short work comes to its end before the next one begins, long work lets others go first, and somebody else has every second turn', async () => {
    const order: string[] = []
    await Promise.all([pieces(order, 'a', 3), pieces(order, 'b', 3)])
    // the first moment of each does not wait
    expect(order.join('')).toMatch(/^ab?aab{2,3}$/)
    order.length = 0
    await Promise.all([pieces(order, 'L', 12), pieces(order, 'a', 3)])
    expect(order.join('')).toMatch(/^La?L{3,5}a{2,3}L{6,8}$/)
    order.length = 0
    await Promise.all([pieces(order, 'L', 12), workFor('somebody else', () => pieces(order, 'o', 3))])
    expect(order.join('')).toMatch(/^Lo?L{1,2}oL{1,2}oL{1,2}o?L{6,10}$/)
  })

  test('with hundreds of them at once, everything else waits for no more than one piece and a little', async () => {
    let all: Promise<unknown> = Promise.resolve()
    const stopped = await longestStop(async () => {
      all = Promise.all(Array.from({ length: 200 }, () => inTurns(work(25), new Turns())))
      await Bun.sleep(1_000)
    })
    // it was two seconds: ten milliseconds for each of them
    expect(stopped).toBeLessThan(150)
    await all
  }, 30_000)

  test('whoever is not needed any more leaves the line at once', async () => {
    const many = Array.from({ length: 50 }, () => inTurns(work(25), new Turns()))
    const call = new AbortController()
    const one = inTurns(work(25), new Turns(call.signal)).catch((error: Error) => error.message)
    await Bun.sleep(20)
    const from = performance.now()
    call.abort(new Error('nobody waits for it'))
    expect(await one).toBe('nobody waits for it')
    expect(performance.now() - from).toBeLessThan(200)
    await Promise.all(many)
  })

  test('rests only when its time is over', async () => {
    // nothing of the tests before is left
    await Bun.sleep(5)
    const turns = new Turns()
    let hasRested = false
    setImmediate(() => { hasRested = true })
    await turns.rest()
    expect([turns.isOver, hasRested]).toEqual([false, false])
    atOnce(work(12))
    expect(turns.isOver).toBe(true)
    await turns.rest()
    expect([turns.isOver, hasRested]).toEqual([false, true])
  })

  test('ends at its next rest after the signal, and with its reason', async () => {
    const call = new AbortController()
    const begun = performance.now()
    setTimeout(() => call.abort(new Error('nobody waits for it')), 30)
    // `expect(…).rejects` of Bun lets no timer come while it waits
    expect(await inTurns(work(3_000), new Turns(call.signal)).catch((error: Error) => error.message)).toBe('nobody waits for it')
    expect(performance.now() - begun).toBeLessThan(1_000)
  })

  test('an error of the work comes as it is', async () => {
    const wrong = function* (): Generator<void, void> {
      yield
      throw new RangeError('too deep')
    }
    await expect(inTurns(wrong(), new Turns())).rejects.toThrow(new RangeError('too deep'))
    expect(() => atOnce(wrong())).toThrow('too deep')
  })
})
