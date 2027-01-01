import { describe, expect, test } from 'bun:test'
import type { ClosedAnswer, MatchedPair } from '@nexgile/data-across/match'
import { MADE_MS, MadePairs } from '../made.ts'

const pairs = (many: number): MatchedPair[] => Array.from({ length: many }, () => ({}) as MatchedPair)

test('pairs are there for ten minutes, and not one moment longer', () => {
  const made = new MadePairs()
  const [few] = [pairs(3)]
  made.put('mine', few, 1_000)
  expect(made.find('mine', 1_000)).toEqual({ pairs: few, at: 1_000 })
  expect(made.find('mine', 1_000 + MADE_MS - 1)?.pairs).toBe(few)
  expect(made.find('somebody else', 1_000)).toBeNull()
  expect(made.find('mine', 1_000 + MADE_MS)).toBeNull()
  // and it is gone, not only hidden
  expect(made.find('mine', 1_000)).toBeNull()
})

test('a clock that went back finds nothing that was made later', () => {
  const made = new MadePairs()
  made.put('mine', pairs(1), 5_000)
  expect(made.find('mine', 4_000)).toBeNull()
})

test('when there are too many, the oldest go, and one that is too large is not kept at all', () => {
  const made = new MadePairs()
  for (const [at, name] of ['a', 'b', 'c'].entries()) made.put(name, pairs(400_000), at)
  expect(['a', 'b', 'c'].map((name) => made.find(name, 3) !== null)).toEqual([false, true, true])
  // the same one again counts once
  made.put('c', pairs(500_000), 4)
  expect(['b', 'c'].map((name) => made.find(name, 4)?.pairs.length)).toEqual([400_000, 500_000])
  made.put('d', pairs(1_000_001), 5)
  expect(['b', 'c', 'd'].map((name) => made.find(name, 5) !== null)).toEqual([true, true, false])
  made.forget()
  expect(made.find('b', 5)).toBeNull()
  made.put('e', pairs(900_000), 6)
  expect(made.find('e', 6)).not.toBeNull()
})

describe('two lists that several people have read, letter by letter the same', () => {
  const never = new AbortController().signal
  const good = (many = 2): ClosedAnswer => ({ ok: true, numbers: {}, learned: {}, pairs: pairs(many), answered: [] }) as never
  /** A comparison that ends when the test says so. */
  const world = () => {
    const made = new MadePairs()
    const clock = { now: 1_000 }
    const runs: Array<{ gist: string; isStopped: () => boolean; ends(answer: ClosedAnswer | Error): void }> = []
    const ask = (gist: string, signal = never) => made.compare(gist, (until) => new Promise((resolve, reject) => {
      until.addEventListener('abort', () => reject(new Error('stopped')))
      runs.push({ gist, isStopped: () => until.aborted, ends: (answer) => (answer instanceof Error ? reject(answer) : resolve(answer)) })
    }), () => clock.now, signal)
    return { made, clock, runs, ask }
  }

  test('are compared once for all who ask at the same time, and for whoever asks within ten minutes', async () => {
    const { clock, runs, ask } = world()
    const all = Array.from({ length: 50 }, () => ask('one'))
    const other = ask('other')
    expect(runs.map(({ gist }) => gist)).toEqual(['one', 'other'])
    const [answer, more] = [good(), good(3)]
    runs[0]!.ends(answer)
    runs[1]!.ends(more)
    expect(new Set(await Promise.all(all))).toEqual(new Set([answer]))
    expect(await other).toBe(more)
    clock.now += MADE_MS - 1
    expect([await ask('one') === answer, runs.length]).toEqual([true, 2])
    clock.now += 1
    const anew = ask('one')
    expect(runs.length).toBe(3)
    runs[2]!.ends(good())
    await anew
  })

  test('whoever goes takes the pairs from nobody, and when all of them are gone it is stopped', async () => {
    const { runs, ask } = world()
    const [first, second] = [new AbortController(), new AbortController()]
    const [one, two, three] = [ask('one', first.signal), ask('one', second.signal), ask('one')]
    first.abort(new Error('the first one has gone'))
    await expect(one).rejects.toThrow('the first one has gone')
    await Bun.sleep(1)
    expect(runs[0]!.isStopped()).toBe(false)
    const answer = good()
    runs[0]!.ends(answer)
    expect([await two, await three]).toEqual([answer, answer])

    const [alone, last] = [new AbortController(), new AbortController()]
    const gone = [ask('two', alone.signal), ask('two', last.signal)]
    for (const of of [alone, last]) of.abort(new Error('gone'))
    expect((await Promise.allSettled(gone)).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    expect([runs.length, runs[1]!.isStopped()]).toEqual([2, true])
    // and who comes now has one of their own
    const now = ask('two')
    await Bun.sleep(1)
    expect(runs.length).toBe(3)
    runs[2]!.ends(answer)
    expect(await now).toBe(answer)
    await expect(ask('two', AbortSignal.abort(new Error('before it began')))).rejects.toThrow('before it began')
  })

  test('a process that somebody ended takes the answer only from whoever began it, and what the lists themselves do not allow is said to all', async () => {
    const { runs, ask } = world()
    const broken = [ask('one'), ask('one'), ask('one')]
    runs[0]!.ends({ ok: false, why: 'broken' })
    expect(await broken[0]!).toEqual({ ok: false, why: 'broken' })
    // one of those that waited begins anew, and the other waits for that
    await Bun.sleep(1)
    expect(runs.length).toBe(2)
    runs[1]!.ends(new Error('the line is cut'))
    expect((await Promise.allSettled([broken[1]!]))[0]).toMatchObject({ status: 'rejected' })
    await Bun.sleep(1)
    expect(runs.length).toBe(3)
    const answer = good()
    runs[2]!.ends(answer)
    expect(await broken[2]!).toBe(answer)

    const large = [ask('two'), ask('two')]
    runs[3]!.ends({ ok: false, why: 'too_much' })
    expect(await Promise.all(large)).toEqual([{ ok: false, why: 'too_much' }, { ok: false, why: 'too_much' }])
    expect(runs.length).toBe(4)
    // nothing of it is kept
    void ask('two').catch(() => {})
    expect(runs.length).toBe(5)
  })

  test('the same pairs of many people take the memory of one', async () => {
    const { made, runs, ask } = world()
    const first = ask('one')
    runs[0]!.ends(good(600_000))
    const answer = (await first) as Extract<ClosedAnswer, { ok: true }>
    for (let n = 0; n < 100; n++) made.put(`person ${n}`, answer.pairs, 1_000)
    expect([made.find('person 0', 1_000) !== null, made.find('person 99', 1_000) !== null]).toEqual([true, true])
    made.put('others', pairs(400_000), 1_000)
    expect(made.find('person 0', 1_000)).not.toBeNull()
    // one pair more, and all of the older ones go, because each of them holds the same
    made.put('one more', pairs(1), 1_000)
    expect([made.find('person 99', 1_000), made.find('others', 1_000)?.pairs.length]).toEqual([null, 400_000])
    made.forget()
    made.put('all', pairs(1_000_000), 1_000)
    expect(made.find('all', 1_000)).not.toBeNull()
  })
})
