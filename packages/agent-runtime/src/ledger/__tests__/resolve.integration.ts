import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Claim, Clock } from '../../contracts/index.ts'
import { carryOut, resolveAttempt, sweepArea, type ResolveOptions } from '../resolve.ts'
import { LATE_ANSWER_MS } from '../states.ts'
import type { LedgerAttempt } from '../types.ts'
import { Bank, type Fault } from './bank.ts'
import { HOUR, ledgerWorld, limit, MINUTE, refund, type LedgerWorld } from './db.ts'

let w: LedgerWorld
let clock: Clock
beforeAll(async () => {
  w = await ledgerWorld()
  // waiting moves the clock: nothing here waits for real
  clock = {
    now: w.clock.now,
    async waitUntil(time, signal) {
      signal?.throwIfAborted()
      w.clock.at = Math.max(w.clock.at, time.getTime())
    },
  }
})
afterAll(async () => {
  await w.drop()
})

const options = (more: Partial<ResolveOptions> = {}): ResolveOptions => ({ clock, signal: new AbortController().signal, answerWithinMs: 30_000, ...more })
async function claimed(claim: Claim): Promise<LedgerAttempt> {
  const r = await w.ledger.claim(claim)
  if (r.kind !== 'claimed') throw new Error(`expected a claim, got ${r.kind}`)
  return r.attempt as LedgerAttempt
}

describe('each fault ends in the state that is true', () => {
  /** What a call without and with a key ends in: state, calls, refunds that were booked, what the limit counts. */
  const TABLE: Array<{ faults: Fault[]; withoutKey: [string, number, number, string]; withKey: [string, number, number, string] }> = [
    { faults: [], withoutKey: ['done', 1, 1, '100 spent'], withKey: ['done', 1, 1, '100 spent'] },
    { faults: ['lost_answer'], withoutKey: ['done', 1, 1, '100 spent'], withKey: ['done', 2, 1, '100 spent'] },
    { faults: ['late'], withoutKey: ['done', 1, 1, '100 spent'], withKey: ['done', 2, 1, '100 spent'] },
    { faults: ['error_500'], withoutKey: ['failed', 1, 0, '0 spent'], withKey: ['done', 2, 1, '100 spent'] },
    { faults: ['error_500', 'error_500', 'error_500'], withoutKey: ['failed', 1, 0, '0 spent'], withKey: ['failed', 3, 0, '0 spent'] },
    { faults: ['refuses'], withoutKey: ['failed', 1, 0, '0 spent'], withKey: ['failed', 1, 0, '0 spent'] },
    { faults: ['down'], withoutKey: ['failed', 1, 0, '0 spent'], withKey: ['failed', 1, 0, '0 spent'] },
    // the second call is refused because the first one did it: a look finds that
    { faults: ['lost_answer', 'refuses'], withoutKey: ['done', 1, 1, '100 spent'], withKey: ['done', 2, 1, '100 spent'] },
  ]
  for (const row of TABLE) {
    for (const keyIsSent of [false, true]) {
      const expected = keyIsSent ? row.withKey : row.withoutKey
      test(`${row.faults.join(', ') || 'no fault'}, ${keyIsSent ? 'with' : 'without'} a key: ${expected.join(', ')}`, async () => {
        const bank = new Bank(clock, keyIsSent)
        bank.faults = [...row.faults]
        const l = limit('100.00')
        const a = await carryOut(w.ledger, await claimed(refund({ keyIsSent, limits: [l] })), bank.tools, options())
        w.clock.forward(HOUR)
        const { reserved, spent } = await w.ledger.used('finance', { ...l, per: 'day' })
        expect([a.state, bank.calls, bank.booked(a), `${spent} spent`]).toEqual(expected)
        expect(reserved).toBe('0')
        expect(a.contradiction).toBeNull()
      })
    }
  }

  test('a no to the second call settles the attempt at once when it holds for the first call too, and else only a look does', async () => {
    const after = async (second: Fault) => {
      const bank = new Bank(clock, true)
      bank.faults = ['error_500', second]
      const a = await carryOut(w.ledger, await claimed(refund({ keyIsSent: true })), bank.tools, options())
      return { state: a.state, by: a.endedBy, code: a.problem?.code, calls: bank.calls, looks: bank.looks }
    }
    expect(await after('refuses_attempt')).toEqual({ state: 'failed', by: 'answer', code: 'no_worker', calls: 2, looks: 0 })
    expect(await after('refuses')).toMatchObject({ state: 'failed', by: 'check', code: 'not_there', calls: 2 })
  })

  test('twice: done by the answer, and the next look is loud', async () => {
    const bank = new Bank(clock, false)
    bank.faults = ['twice']
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options())
    expect(a.state).toBe('done')
    expect(await w.ledger.saw('finance', a.attemptId, await bank.tools.look(a, new AbortController().signal), 'check')).toMatchObject({ kind: 'contradiction', attempt: { contradiction: { kind: 'more_than_once', times: 2 } } })
  })

  test('nobody can read the system: unknown, and the call went out once', async () => {
    const bank = new Bank(clock, false)
    bank.faults = ['lost_answer']
    bank.isBlind = true
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
    expect(a).toMatchObject({ state: 'unknown', sent: 1, problem: { code: 'not_known', message: 'The Runtime could not find out (Error).' } })
    expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '100', spent: '0' })
    // the agent asks again: it gets the same attempt, and nothing is called
    const again = await w.ledger.claim(claim)
    expect(again).toMatchObject({ kind: 'exists', attempt: { attemptId: a.attemptId, state: 'unknown' } })
    expect((await carryOut(w.ledger, a, bank.tools, options())).state).toBe('unknown')
    expect(bank.calls).toBe(1)
  })

  test('the action says how long late answers take', async () => {
    const bank = new Bank(clock, false)
    bank.faults = ['late']
    bank.lateBy = 9 * MINUTE
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options({ lateMs: 10 * MINUTE }))
    expect([a.state, bank.booked(a)]).toEqual(['done', 1])
  })
})

describe('the system says yes, and a look has to show it', () => {
  test('it shows at once: done after one look, with the answer of the call', async () => {
    const bank = new Bank(clock, false)
    bank.showsAfter = 0
    const l = limit('100.00')
    const a = await carryOut(w.ledger, await claimed(refund({ limits: [l] })), bank.tools, options())
    expect(a).toMatchObject({ state: 'done', endedBy: 'check', output: { refund: 'rf-answer' } })
    expect([bank.calls, bank.looks]).toEqual([1, 1])
    expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '0', spent: '100' })
  })

  test('it shows three seconds later: done after four seconds, and never called again, also with a key', async () => {
    const bank = new Bank(clock, true)
    bank.showsAfter = 3_000
    const from = w.clock.at
    const a = await carryOut(w.ledger, await claimed(refund({ keyIsSent: true })), bank.tools, options())
    expect([a.state, bank.calls, bank.looks, w.clock.at - from]).toEqual(['done', 1, 4, 4_000])
  })

  test('it never shows: unknown and not failed, because a freed key could book a second time', async () => {
    const bank = new Bank(clock, false)
    bank.showsAfter = 20 * MINUTE
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
    expect(a).toMatchObject({ state: 'unknown', output: null, problem: { code: 'not_shown' } })
    expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '100' })
    expect(await w.ledger.claim(claim)).toMatchObject({ kind: 'exists' })
    // later looks: nothing is no proof either, and what shows at last settles it with the first answer
    w.clock.forward(15 * MINUTE - 1)
    const look = async () => w.ledger.saw('finance', a.attemptId, await bank.tools.look(a, new AbortController().signal), 'check')
    expect(await look()).toMatchObject({ kind: 'same', attempt: { state: 'unknown' } })
    w.clock.forward(HOUR)
    expect(await look()).toMatchObject({ kind: 'settled', attempt: { state: 'done', output: { refund: 'rf-answer' } } })
  })

  test('the process stops between the yes and the look: the next one looks, and the answer is not lost', async () => {
    const bank = new Bank(clock, false)
    bank.showsAfter = 0
    const a = await claimed(refund())
    const sent = await w.ledger.send('finance', a.attemptId)
    expect((await w.ledger.saw('finance', a.attemptId, await bank.tools.call(sent, new AbortController().signal), 'answer')).attempt).toMatchObject({ state: 'sent', isAnswered: true, output: null })
    const again = await carryOut(w.ledger, (await w.ledger.get('finance', a.attemptId))!, bank.tools, options())
    expect(again).toMatchObject({ state: 'done', output: { refund: 'rf-answer' } })
    expect(bank.calls).toBe(1)
  })

  test('a person who saw it keeps the answer of the call', async () => {
    const bank = new Bank(clock, false)
    bank.showsAfter = 20 * MINUTE
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options())
    expect(await w.ledger.answer('finance', a.attemptId, { person: 'mia', saw: 'happened', where: 'the list of refunds', words: 'It is there.' })).toMatchObject({ attempt: { state: 'done', output: { refund: 'rf-answer' } } })
  })
})

describe('the sweep', () => {
  const sweep = (bank: Bank, more: Partial<ResolveOptions> = {}) => sweepArea(w.ledger, 'finance', async () => bank.tools, options({ patienceMs: 0, ...more }))
  /** Attempts of other tests are not of interest. */
  const quiet = () => w.sql`update action_attempts set look_at = null`

  test('an answer that comes after the last look: a loud entry within the hour', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    bank.faults = ['late']
    bank.lateBy = 20 * MINUTE
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options())
    expect([a.state, bank.booked(a)]).toEqual(['failed', 0])
    expect(await sweep(bank)).toMatchObject({ looked: 0 })
    w.clock.forward(30 * MINUTE)
    expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 1 })
    expect(await w.ledger.get('finance', a.attemptId)).toMatchObject({ state: 'failed', contradiction: { kind: 'happened_after_all' }, lookAt: null })
    expect(await sweep(bank)).toMatchObject({ looked: 0 })
  })

  describe('the first call does its work long after it had failed, and a second attempt went out meanwhile', () => {
    async function tried(second: Fault): Promise<{ bank: Bank; first: LedgerAttempt; next: LedgerAttempt }> {
      await quiet()
      const bank = new Bank(clock, false)
      bank.faults = ['late', second]
      bank.lateBy = 20 * MINUTE
      const claim = refund()
      const first = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
      expect([first.state, bank.booked(first)]).toEqual(['failed', 0])
      const next = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
      w.clock.forward(30 * MINUTE)
      return { bank, first, next }
    }

    test('the second did it too: that is twice, and a loud entry within the hour', async () => {
      const { bank, first, next } = await tried('none')
      expect([next.state, bank.booked(next)]).toEqual(['done', 2])
      expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 1 })
      expect(await w.ledger.get('finance', next.attemptId)).toMatchObject({ state: 'done', contradiction: { kind: 'more_than_once', times: 2 } })
      // a look could not tell them apart, so it is said once
      expect(await w.ledger.get('finance', first.attemptId)).toMatchObject({ contradiction: null, lookAt: null })
    })

    test('the second was refused: it happened after all, and a third attempt does not go out', async () => {
      const { bank, next } = await tried('refuses')
      expect([next.state, next.problem?.code, bank.booked(next)]).toEqual(['failed', 'http_409', 1])
      expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 1 })
      expect(await w.ledger.get('finance', next.attemptId)).toMatchObject({ state: 'failed', contradiction: { kind: 'happened_after_all' } })
      expect(await w.ledger.claim(refund({ key: next.key as string[], input: next.input }))).toMatchObject({ kind: 'exists', attempt: { attemptId: next.attemptId } })
    })

    test('the second never left: the first one is still looked for', async () => {
      await quiet()
      const bank = new Bank(clock, false)
      bank.faults = ['late']
      bank.lateBy = 20 * MINUTE
      const claim = refund()
      await carryOut(w.ledger, await claimed(claim), bank.tools, options())
      const next = await claimed(claim)
      await w.ledger.giveBack('finance', next.attemptId, { code: 'stopped', message: 'A person stopped it.' })
      w.clock.forward(30 * MINUTE)
      expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 1 })
    })
  })

  test('two looks after a second attempt, and none when the system itself had refused the first one or when that is days ago', async () => {
    const lookAt = async (first: Fault, pause: number): Promise<number | null> => {
      await quiet()
      const bank = new Bank(clock, false)
      bank.faults = [first]
      const claim = refund()
      await carryOut(w.ledger, await claimed(claim), bank.tools, options())
      w.clock.forward(pause)
      const { attemptId, state } = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
      expect(state).toBe('done')
      const next = (await w.ledger.get('finance', attemptId))!.lookAt
      if (next) {
        for (const wait of [30 * MINUTE, 24 * HOUR]) {
          w.clock.forward(wait)
          expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 0 })
        }
        w.clock.forward(1_000 * HOUR)
        expect(await sweep(bank)).toMatchObject({ looked: 0 })
      }
      return next && next.getTime() - w.clock.at
    }
    expect(await lookAt('error_500', 0)).not.toBeNull()
    expect(await lookAt('refuses', 0)).toBeNull()
    expect(await lookAt('error_500', 30 * HOUR)).toBeNull()
  })

  test('several Runtimes look at the same time: that is one look, and the later ones still come', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    bank.faults = ['late']
    bank.lateBy = 20 * MINUTE
    const { attemptId } = await claimed(refund())
    await bank.tools.call(await w.ledger.send('finance', attemptId, { answerWithinMs: 30_000 }), new AbortController().signal)
    // each looks before one of them has written what it saw
    const together = async () => {
      let looking = 0
      const all = Promise.withResolvers<void>()
      const slow = { ...bank.tools, async look(...args: Parameters<typeof bank.tools.look>) {
        // also a look that fails waits for the others: else the last sweep can find nothing due any more
        return await bank.tools.look(...args).finally(() => {
          if (++looking === 3) all.resolve()
          return all.promise
        })
      } }
      const rounds = await Promise.all([1, 2, 3].map(() => sweepArea(w.ledger, 'finance', async () => slow, options({ patienceMs: 0 }))))
      expect(rounds.map(({ looked }) => looked)).toEqual([1, 1, 1])
    }
    const nextIn = async () => (await w.ledger.get('finance', attemptId))!.lookAt!.getTime() - w.clock.at

    w.clock.forward(30_000 + LATE_ANSWER_MS)
    await together()
    expect(await w.ledger.get('finance', attemptId)).toMatchObject({ state: 'failed', endedBy: 'check' })
    expect(await nextIn()).toBe(30 * MINUTE)

    bank.isBlind = true
    w.clock.forward(30 * MINUTE)
    await together()
    expect(await nextIn()).toBe(24 * HOUR)
  })

  test('an unknown result settles by itself once the system can be read again', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    bank.faults = ['lost_answer']
    bank.isBlind = true
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options())
    expect(a.state).toBe('unknown')
    for (const wait of [15 * MINUTE, HOUR]) {
      w.clock.forward(wait - 1)
      expect(await sweep(bank)).toMatchObject({ looked: 0 })
      w.clock.forward(1)
      expect(await sweep(bank)).toMatchObject({ looked: 1, settled: 0 })
    }
    bank.isBlind = false
    w.clock.forward(4 * HOUR)
    expect(await sweep(bank)).toMatchObject({ looked: 1, settled: 1 })
    expect(await w.ledger.get('finance', a.attemptId)).toMatchObject({ state: 'done', endedBy: 'check', output: { refund: 'rf-1' } })
  })

  test('it stops looking after some days, and a person still finds it', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    bank.isBlind = true
    bank.faults = ['error_500']
    const a = await carryOut(w.ledger, await claimed(refund()), bank.tools, options())
    let looks = 0
    for (let hour = 0; hour < 14 * 24; hour++) {
      w.clock.forward(HOUR)
      looks += (await sweep(bank)).looked
    }
    expect(looks).toBe(5)
    expect((await w.ledger.unknown('finance', 1000)).map((x) => x.attemptId)).toContain(a.attemptId)
  })

  test('the process stopped after the call left: the next one looks, waits and settles it, and calls nothing without a key', async () => {
    for (const keyIsSent of [false, true]) {
      await quiet()
      const bank = new Bank(clock, keyIsSent)
      const a = await claimed(refund({ keyIsSent }))
      const sent = await w.ledger.send('finance', a.attemptId, { answerWithinMs: 30_000 })
      await bank.tools.call(sent, new AbortController().signal)
      // while the caller may still be there, nobody touches it
      expect(await sweep(bank)).toMatchObject({ looked: 0 })
      w.clock.forward(31_000)
      expect(await sweep(bank)).toMatchObject({ looked: 1, settled: 1 })
      expect([keyIsSent, bank.calls, bank.booked(sent)]).toEqual([keyIsSent, keyIsSent ? 2 : 1, 1])
      expect((await w.ledger.get('finance', a.attemptId))!.state).toBe('done')
    }
  })

  test('the process stopped before the call left: no repeat without a key, and a proven failure in the end', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    const a = await claimed(refund())
    await w.ledger.send('finance', a.attemptId, { answerWithinMs: 30_000 })
    w.clock.forward(30_000)
    expect(await sweep(bank)).toMatchObject({ looked: 1, settled: 0 })
    expect(await sweep(bank)).toMatchObject({ looked: 0 })
    w.clock.forward(LATE_ANSWER_MS)
    expect(await sweep(bank)).toMatchObject({ looked: 1, settled: 1 })
    expect([(await w.ledger.get('finance', a.attemptId))!.state, bank.calls]).toEqual(['failed', 0])
  })

  test('the release is gone: a person has to look', async () => {
    await quiet()
    const a = await claimed(refund({ keyIsSent: true }))
    await w.ledger.send('finance', a.attemptId, { answerWithinMs: 30_000 })
    w.clock.forward(30_000)
    const round = () => sweepArea(w.ledger, 'finance', async () => null, options({ patienceMs: 0 }))
    await round()
    w.clock.forward(LATE_ANSWER_MS)
    expect(await round()).toMatchObject({ settled: 1 })
    expect(await w.ledger.get('finance', a.attemptId)).toMatchObject({ state: 'unknown', sent: 1, problem: { code: 'release_gone' } })
  })

  test('after a second attempt with the same key only that one is looked at: a look at the first would see the second one', async () => {
    await quiet()
    const bank = new Bank(clock, false)
    bank.faults = ['error_500']
    const claim = refund()
    const first = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
    expect(first.state).toBe('failed')
    const second = await carryOut(w.ledger, await claimed(claim), bank.tools, options())
    expect(second.state).toBe('done')
    w.clock.forward(HOUR)
    expect(await sweep(bank)).toMatchObject({ looked: 1, contradicted: 0 })
    for (const { attemptId } of [first, second]) expect((await w.ledger.get('finance', attemptId))!.contradiction).toBeNull()
  })
})

describe('several workers and a stop', () => {
  test('of ten workers that restart the same call, one does it, and all get its result', async () => {
    const bank = new Bank(clock, false)
    const a = await claimed(refund())
    const all = await Promise.all(Array.from({ length: 10 }, () => carryOut(w.ledger, a, bank.tools, options())))
    expect(all.map((x) => x.state)).toEqual(Array.from({ length: 10 }, () => 'done'))
    expect([bank.calls, bank.booked(a)]).toEqual([1, 1])
  })

  test('of ten workers that go on with a call that has a key, the business is done once', async () => {
    const bank = new Bank(clock, true)
    bank.faults = ['lost_answer', 'error_500']
    const a = await claimed(refund({ keyIsSent: true }))
    const all = await Promise.all(Array.from({ length: 10 }, () => carryOut(w.ledger, a, bank.tools, options())))
    expect(new Set(all.map((x) => x.state))).toEqual(new Set(['done']))
    expect(bank.booked(a)).toBe(1)
    expect(bank.calls).toBeLessThanOrEqual(3)
  })

  test('a stop before the call: nothing is called', async () => {
    const bank = new Bank(clock, false)
    const stop = new AbortController()
    stop.abort(new Error('canceled'))
    expect((await carryOut(w.ledger, await claimed(refund()), bank.tools, options({ signal: stop.signal }))).state).toBe('claimed')
    expect(bank.calls).toBe(0)
  })

  test('a stop while the call is out: its answer still counts', async () => {
    const bank = new Bank(clock, false)
    const stop = new AbortController()
    const tools = { ...bank.tools, call: async (a: LedgerAttempt, signal: AbortSignal) => (stop.abort(new Error('canceled')), bank.tools.call(a, signal)) }
    expect((await carryOut(w.ledger, await claimed(refund()), tools, options({ signal: stop.signal }))).state).toBe('done')
  })

  test('a stop during a look does not make the result unknown', async () => {
    const bank = new Bank(clock, false)
    bank.faults = ['error_500']
    const stop = new AbortController()
    const tools = { ...bank.tools, look: async () => (stop.abort(new Error('canceled')), Promise.reject(new Error('aborted'))) }
    const a = await carryOut(w.ledger, await claimed(refund()), tools, options({ signal: stop.signal, lateMs: 0 }))
    expect(a.state).toBe('sent')
    expect((await resolveAttempt(w.ledger, a, bank.tools, options())).state).toBe('failed')
  })
})
