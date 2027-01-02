/** LST-4: how many of one organisation stand in front of its lock. */
import { describe, expect, test } from 'bun:test'
import { OrgTurns } from '../turns.ts'

const held = () => {
  let go = () => {}
  const until = new Promise<void>((resolve) => (go = resolve))
  return { until, go }
}

describe('whoever decides about the threads of an organisation takes turns', () => {
  test('two at once, the others in their order; another organisation waits for none of them', async () => {
    const turns = new OrgTurns(2, 1_000)
    const began: string[] = []
    const gates = Array.from({ length: 5 }, held)
    const all = gates.map(({ until }, n) => turns.take('a', async () => {
      began.push(`a${n}`)
      await until
      return n
    }))
    expect(await turns.take('b', async () => 'b')).toBe('b')
    expect([began, turns.size]).toEqual([['a0', 'a1'], 1])
    gates[1]!.go()
    await all[1]
    await Bun.sleep(1)
    expect(began).toEqual(['a0', 'a1', 'a2'])
    for (const { go } of gates) go()
    expect(await Promise.all(all)).toEqual([0, 1, 2, 3, 4])
    expect([began, turns.size]).toEqual([['a0', 'a1', 'a2', 'a3', 'a4'], 0])
  })

  test('one that fails gives its place on', async () => {
    const turns = new OrgTurns(1, 1_000)
    const one = turns.take('a', async () => {
      await Bun.sleep(5)
      throw new Error('no')
    })
    const two = turns.take('a', async () => 'yes')
    await expect(one).rejects.toThrow('no')
    expect([await two, turns.size]).toEqual(['yes', 0])
  })

  test('whoever waits for too long hears in a sentence when to come again, and takes no place later', async () => {
    const turns = new OrgTurns(1, 30)
    const { until, go } = held()
    const first = turns.take('a', () => until)
    let refused = 0
    let isDecided = false
    const error = await turns.take('a', async () => void (isDecided = true), () => refused++).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'rate_limited', message: expect.stringMatching(/^Very many threads .* again in a few seconds\.$/), details: { limitKey: 'cowork_threads.turns', retryAfterSeconds: 5 } })
    go()
    await first
    expect([refused, isDecided, turns.size, await turns.take('a', async () => 'later')]).toEqual([1, false, 0, 'later'])
  })
})
