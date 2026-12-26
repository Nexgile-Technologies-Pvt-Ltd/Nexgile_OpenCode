/** Long work in pieces: it gives what it gave in one piece, everything else goes on meanwhile, and it ends when nobody waits for it any more. */
import { describe, expect, test } from 'bun:test'
import { longestStop } from '../../testing/standstill.ts'
import { atOnce, inTurns, Turns } from '../index.ts'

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

  test('two of them take turns', async () => {
    const order: string[] = []
    const one = async (name: string) => {
      const turns = new Turns()
      for (let i = 0; i < 3; i++) {
        atOnce(work(12))
        order.push(name)
        await turns.rest()
      }
    }
    await Promise.all([one('a'), one('b')])
    expect(order.join('')).toBe('ababab')
  })

  test('rests only when its time is over', async () => {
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
