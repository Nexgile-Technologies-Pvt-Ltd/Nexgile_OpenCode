import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ATTEMPT_STATES, LedgerRefused, type Attempt, type Claim, type ClaimResult, type Json, type JsonObject, type LimitUse } from '../../contracts/index.ts'
import { findActions, searchRuns } from '../../store/index.ts'
import { ATTEMPT_WAYS, LATE_ANSWER_MS } from '../states.ts'
import type { Evidence, LedgerAttempt } from '../types.ts'
import { HOUR, ledgerWorld, limit, MINUTE, refund, type LedgerWorld } from './db.ts'

let w: LedgerWorld
beforeAll(async () => {
  w = await ledgerWorld()
})
afterAll(async () => {
  await w.drop()
})

const claimed = (r: ClaimResult): Attempt => {
  if (r.kind !== 'claimed') throw new Error(`expected a claim, got ${JSON.stringify(r)}`)
  return r.attempt
}
/** An attempt whose call went out and brought nothing yet. */
async function sent(claim: Claim): Promise<LedgerAttempt> {
  const a = claimed(await w.ledger.claim(claim))
  return w.ledger.send(claim.scope.areaId, a.attemptId, { answerWithinMs: 30_000 })
}
const UNCLEAR: Evidence = { saw: 'unclear', code: 'http_504', message: 'the list of refunds could not be read' }
const NOT_THERE: Evidence = { saw: 'not_happened', code: 'not_there', message: 'There is no such refund.' }
async function unknown(claim: Claim): Promise<LedgerAttempt> {
  const a = await sent(claim)
  w.clock.forward(30_000 + LATE_ANSWER_MS)
  const r = await w.ledger.saw('finance', a.attemptId, UNCLEAR, 'check')
  expect([r.kind, r.attempt.state]).toEqual(['settled', 'unknown'])
  return r.attempt
}
const used = async (l: LimitUse) => {
  const { reserved, spent } = await w.ledger.used('finance', l)
  return `${reserved} reserved, ${spent} spent`
}
const said = { person: 'p-ivan', saw: 'happened', where: 'List of refunds in Ledgerly', words: 'Refund rf-9 of 100 euros from 10:02.' } as const

describe('the key', () => {
  test('the same key and input: the first attempt comes back, and the amount is reserved once', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = claimed(await w.ledger.claim(claim))
    expect(a).toMatchObject({ state: 'claimed', sent: 0, key: claim.key, scope: claim.scope, output: null, problem: null, settledBy: null, claimedAt: w.clock.now().toISOString() })
    const again = await w.ledger.claim({ ...claim, scope: { ...claim.scope, runId: 'run-finance-2' } })
    expect(again).toMatchObject({ kind: 'exists', attempt: { attemptId: a.attemptId } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })

  test('after it was done, the first result comes back', async () => {
    const claim = refund()
    const a = await sent(claim)
    await w.ledger.settle('finance', a.attemptId, { state: 'done', output: { refund: 'rf-1', note: 'gebucht 😀' } })
    expect(await w.ledger.claim(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId: a.attemptId, state: 'done', output: { refund: 'rf-1', note: 'gebucht 😀' } } })
  })

  test('the same key with another input is key_reused, and nothing is reserved for it', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = claimed(await w.ledger.claim(claim))
    expect(await w.ledger.claim({ ...claim, input: { amount: '200.00' }, limits: [{ ...l, amount: '200.00' }] })).toMatchObject({ kind: 'key_reused', attempt: { attemptId: a.attemptId } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })

  test('a key is of one area and one action', async () => {
    const claim = refund()
    claimed(await w.ledger.claim(claim))
    claimed(await w.ledger.claim({ ...claim, scope: { ...claim.scope, areaId: 'sales', runId: 'run-sales' } }))
    claimed(await w.ledger.claim({ ...claim, actionId: 'send-letter' }))
  })

  test('an action without any input has a key too', async () => {
    const claim = refund({ input: {} })
    claimed(await w.ledger.claim(claim))
    expect((await w.ledger.claim(claim)).kind).toBe('exists')
  })

  test('a key with an empty field and an area that is not there are errors', async () => {
    await expect(w.ledger.claim(refund({ key: ['case-1', ''] }))).rejects.toThrow('a key field has no value')
    await expect(w.ledger.claim(refund({}, 'nowhere'))).rejects.toThrow()
  })

  test('50 callers with one key at the same moment: one gets it, the amount is reserved once', async () => {
    for (let round = 0; round < 10; round++) {
      const l = limit('100.00')
      const claim = refund({ limits: [l] })
      const all = await Promise.all(Array.from({ length: 50 }, () => w.ledger.claim(claim)))
      expect(all.filter((r) => r.kind === 'claimed')).toHaveLength(1)
      expect(all.filter((r) => r.kind === 'exists')).toHaveLength(49)
      expect(new Set(all.map((r) => 'attempt' in r && r.attempt.attemptId)).size).toBe(1)
      expect(await used(l)).toBe('100 reserved, 0 spent')
    }
  })

  test('a call that never left is a failure: it frees the key and the amount', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = claimed(await w.ledger.claim(claim))
    const problem = { code: 'stopped', message: 'A stop came before the call.' }
    expect(await w.ledger.settle('finance', a.attemptId, { state: 'failed', problem })).toMatchObject({ state: 'failed', problem, sent: 0, lookAt: null })
    expect(await used(l)).toBe('0 reserved, 0 spent')
    await expect(w.ledger.send('finance', a.attemptId)).rejects.toThrow(LedgerRefused)
    expect(claimed(await w.ledger.claim(claim)).attemptId).not.toBe(a.attemptId)
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })

  test('a person who ends it before the call left says enough: nobody has to look for it later', async () => {
    const a = claimed(await w.ledger.claim(refund()))
    const by = { actor: { kind: 'person', id: 'p-ivan' } as const, saw: 'I stopped it.' }
    expect(await w.ledger.settle('finance', a.attemptId, { state: 'failed', problem: { code: 'stopped', message: 'Stopped.' } }, by)).toMatchObject({ state: 'failed', endedBy: 'person', lookAt: null })
  })

  test('without a key for the business system nobody can send it twice', async () => {
    const a = await sent(refund())
    await expect(w.ledger.send('finance', a.attemptId)).rejects.toThrow('the call may be on its way')
    const b = claimed(await w.ledger.claim(refund()))
    const both = await Promise.allSettled([1, 2].map(() => w.ledger.send('finance', b.attemptId)))
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  test('with a key it may be sent again, and of two workers one does it', async () => {
    const a = await sent(refund({ keyIsSent: true }))
    const both = await Promise.allSettled([1, 2].map(() => w.ledger.send('finance', a.attemptId, { seen: 1 })))
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((await w.ledger.get('finance', a.attemptId))!.sent).toBe(2)
    expect((await w.ledger.send('finance', a.attemptId)).sent).toBe(3)
  })

  test('after a proven failure the key is free, also for another input, and the business system gets the same key', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = await sent(claim)
    await w.ledger.saw('finance', a.attemptId, { saw: 'not_happened', code: 'invoice_locked', message: 'The invoice is locked.' }, 'answer')
    expect(await used(l)).toBe('0 reserved, 0 spent')
    const b = await sent({ ...claim, input: { corrected: true } })
    expect(b.attemptId).not.toBe(a.attemptId)
    expect(b.sentKey).toBe(a.sentKey)
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })
})

describe('limits', () => {
  test('0 is allowed, a negative amount and other texts are not', async () => {
    const l = limit('0')
    claimed(await w.ledger.claim(refund({ limits: [l] })))
    for (const amount of ['-100.00', '-0', '1e3', '', '100,00', 'all', '0.1234567', 100 as unknown as string]) {
      expect(await w.ledger.claim(refund({ limits: [{ ...l, amount }] }))).toMatchObject({ kind: 'refused', code: 'bad_amount' })
    }
    expect(await used(l)).toBe('0 reserved, 0 spent')
  })

  test('the whole limit fits, one cent more does not, also as the first amount of a day', async () => {
    const l = limit('5000.01')
    expect(await w.ledger.claim(refund({ limits: [l] }))).toEqual({ kind: 'over_limit', counter: l.counter, left: '5000' })
    claimed(await w.ledger.claim(refund({ limits: [{ ...l, amount: '5000.00' }] })))
    expect(await w.ledger.claim(refund({ limits: [{ ...l, amount: '0.01' }] }))).toEqual({ kind: 'over_limit', counter: l.counter, left: '0' })
  })

  test('amounts are exact: ten times 0.10 is 1', async () => {
    const l = limit('0.10', { max: '1' })
    for (let i = 0; i < 10; i++) claimed(await w.ledger.claim(refund({ limits: [l] })))
    expect(await w.ledger.claim(refund({ limits: [{ ...l, amount: '0.000001' }] }))).toMatchObject({ kind: 'over_limit' })
    expect(await used(l)).toBe('1 reserved, 0 spent')
  })

  test('another currency than the limit counts is refused and never converted', async () => {
    const l = limit('10.00')
    claimed(await w.ledger.claim(refund({ limits: [l] })))
    for (const currency of ['USD', null]) expect(await w.ledger.claim(refund({ limits: [{ ...l, currency }] }))).toMatchObject({ kind: 'refused', code: 'other_currency' })
    expect(await used(l)).toBe('10 reserved, 0 spent')
  })

  test('a limit that counts pieces has no currency', async () => {
    const l = limit('1', { max: '2', currency: null })
    for (let i = 0; i < 2; i++) claimed(await w.ledger.claim(refund({ limits: [l] })))
    expect(await w.ledger.claim(refund({ limits: [l] }))).toMatchObject({ kind: 'over_limit' })
  })

  test('a refused amount leaves no key behind: a smaller one may follow', async () => {
    const l = limit('6000.00')
    const claim = refund({ limits: [l] })
    expect(await w.ledger.claim(claim)).toMatchObject({ kind: 'over_limit' })
    claimed(await w.ledger.claim({ ...claim, input: { amount: '50.00' }, limits: [{ ...l, amount: '50.00' }] }))
  })

  test('the limit is lowered below what is spent: new requests are refused, nothing else happens', async () => {
    const l = limit('3000.00')
    const a = await sent(refund({ limits: [l] }))
    await w.ledger.settle('finance', a.attemptId, { state: 'done', output: null })
    for (const amount of ['0', '1.00']) expect(await w.ledger.claim(refund({ limits: [{ ...l, amount, max: '2000.00' }] }))).toMatchObject({ kind: 'over_limit', left: '0' })
    expect(await used(l)).toBe('0 reserved, 3000 spent')
    expect((await w.ledger.get('finance', a.attemptId))!.state).toBe('done')
  })

  test('of two limits the second one refuses: nothing is reserved in the first', async () => {
    const [agent, area] = [limit('100.00', { counter: 'both/a' }), limit('100.00', { counter: 'both/b', max: '50.00' })]
    expect(await w.ledger.claim(refund({ limits: [agent, area] }))).toMatchObject({ kind: 'over_limit', counter: area.counter })
    expect(await used(agent)).toBe('0 reserved, 0 spent')
    await expect(w.ledger.claim(refund({ limits: [agent, agent] }))).rejects.toThrow('is named twice')
  })

  test('each area and each case has a counter of its own', async () => {
    const l = limit('5000.00')
    claimed(await w.ledger.claim(refund({ limits: [l] })))
    claimed(await w.ledger.claim(refund({ limits: [l] }, 'sales')))
    const forCase = limit('5000.00', { per: 'case' })
    const claim = refund({ limits: [forCase] })
    claimed(await w.ledger.claim(claim))
    expect(await w.ledger.claim(refund({ limits: [forCase], scope: claim.scope }))).toMatchObject({ kind: 'over_limit' })
    claimed(await w.ledger.claim(refund({ limits: [forCase] })))
  })

  test('a day ends at midnight in the time zone of the area, and an amount stays in the day it was reserved in', async () => {
    const l = limit('5000.00')
    const before = w.clock.at
    w.clock.at = Date.UTC(2027, 0, 9, 22, 59, 59, 999) // one millisecond before midnight in Berlin
    const a = await sent(refund({ limits: [l] }))
    expect(await w.ledger.claim(refund({ limits: [{ ...l, amount: '1.00' }] }))).toMatchObject({ kind: 'over_limit' })
    w.clock.forward(1)
    claimed(await w.ledger.claim(refund({ limits: [{ ...l, amount: '4999.00' }] })))
    await w.ledger.settle('finance', a.attemptId, { state: 'done', output: null })
    expect(await used(l)).toBe('4999 reserved, 0 spent')
    w.clock.forward(-1)
    expect(await used(l)).toBe('0 reserved, 5000 spent')
    w.clock.at = before
  })

  test('the days of the clock change have one limit for 23 and for 25 hours', async () => {
    const before = w.clock.at
    for (const [start, hours] of [['2027-03-27T23:00:00Z', 23], ['2027-10-30T22:00:00Z', 25]] as const) {
      const l = limit('100.00', { max: `${hours}00.00` })
      w.clock.at = Date.parse(start)
      for (let hour = 0; hour < hours; hour++) {
        claimed(await w.ledger.claim(refund({ limits: [l] })))
        w.clock.forward(HOUR)
      }
      w.clock.forward(-1)
      expect(await w.ledger.claim(refund({ limits: [l] }))).toMatchObject({ kind: 'over_limit' })
      w.clock.forward(1)
      claimed(await w.ledger.claim(refund({ limits: [l] })))
    }
    w.clock.at = before
  })

  test('two limits in both orders at the same moment: no deadlock', async () => {
    for (let round = 0; round < 20; round++) {
      const [a, b] = [limit('1.00'), limit('1.00')]
      const all = await Promise.all(Array.from({ length: 40 }, (_, i) => w.ledger.claim(refund({ limits: i % 2 ? [a, b] : [b, a] }))))
      const ids = all.map((r) => claimed(r).attemptId)
      expect(await used(a)).toBe('40 reserved, 0 spent')
      await Promise.all(ids.map((id) => w.ledger.settle('finance', id, { state: 'failed', problem: { code: 'stopped', message: 'A stop.' } })))
      expect([await used(a), await used(b)]).toEqual(['0 reserved, 0 spent', '0 reserved, 0 spent'])
    }
  }, 30_000)
})

describe('the end of an attempt', () => {
  test('done: the amount is spent, once', async () => {
    const l = limit('100.00')
    const a = await sent(refund({ limits: [l] }))
    expect(await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output: 1 }, 'answer')).toMatchObject({ kind: 'settled', attempt: { state: 'done', output: 1, endedBy: 'answer' } })
    expect(await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output: 2 }, 'check')).toMatchObject({ kind: 'same', attempt: { output: 1 } })
    expect(await w.ledger.settle('finance', a.attemptId, { state: 'done', output: 3 })).toMatchObject({ output: 1 })
    expect(await used(l)).toBe('0 reserved, 100 spent')
  })

  test('another end than the first is refused, and an unknown one needs somebody who says it', async () => {
    const problem = { code: 'x', message: 'x' }
    const a = await sent(refund())
    await w.ledger.settle('finance', a.attemptId, { state: 'done', output: null })
    for (const state of ['failed', 'unknown'] as const) await expect(w.ledger.settle('finance', a.attemptId, { state, problem })).rejects.toThrow(LedgerRefused)
    const b = claimed(await w.ledger.claim(refund()))
    await expect(w.ledger.settle('finance', b.attemptId, { state: 'done', output: null })).rejects.toThrow('it was not sent')
    const c = await unknown(refund())
    await expect(w.ledger.settle('finance', c.attemptId, { state: 'done', output: null })).rejects.toThrow('somebody has to say')
    const by = { actor: { kind: 'person', id: 'p-ivan' } as const, saw: 'It is in the list of refunds.' }
    expect(await w.ledger.settle('finance', c.attemptId, { state: 'done', output: null }, by)).toMatchObject({ state: 'done', settledBy: by })
  })

  test('a call that has left is not given back: another worker sent it meanwhile, so the key and the amount stay taken', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const a = await sent(claim)
    const problem = { code: 'stopped', message: 'A person stopped it.' }
    expect(await w.ledger.giveBack('finance', a.attemptId, problem)).toMatchObject({ state: 'sent', problem: null })
    expect(await w.ledger.claim(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId: a.attemptId, state: 'sent' } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
    await w.ledger.settle('finance', a.attemptId, { state: 'done', output: null })
    expect((await w.ledger.giveBack('finance', a.attemptId, problem)).state).toBe('done')
    expect(await used(l)).toBe('0 reserved, 100 spent')
  })

  test('nothing can be seen of a call that never left', async () => {
    const a = claimed(await w.ledger.claim(refund()))
    for (const from of ['answer', 'check'] as const) await expect(w.ledger.saw('finance', a.attemptId, NOT_THERE, from)).rejects.toThrow(LedgerRefused)
    expect((await w.ledger.get('finance', a.attemptId))!.state).toBe('claimed')
  })

  test('an answer that proves nothing leaves it open; a look too early that shows nothing is no proof', async () => {
    const l = limit('100.00')
    const a = await sent(refund({ limits: [l] }))
    w.clock.forward(1000)
    expect(await w.ledger.saw('finance', a.attemptId, UNCLEAR, 'answer')).toMatchObject({ kind: 'same', attempt: { state: 'sent', answerBy: w.clock.now() } })
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'same', attempt: { state: 'sent', lookedAt: w.clock.now() } })
    w.clock.forward(LATE_ANSWER_MS - 1)
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'same', attempt: { state: 'sent' } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
    w.clock.forward(1)
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'settled', attempt: { state: 'failed', endedBy: 'check', problem: { code: 'not_there' } } })
    expect(await used(l)).toBe('0 reserved, 0 spent')
  })

  test('the last look is not clear: unknown, and the amount stays reserved', async () => {
    const l = limit('100.00')
    const a = await unknown(refund({ limits: [l] }))
    expect(a).toMatchObject({ endedBy: null, settledBy: null, problem: { code: 'http_504', message: 'the list of refunds could not be read' } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
    expect((await w.ledger.unknown('finance')).map((x) => x.attemptId)).toContain(a.attemptId)
    expect((await w.ledger.unknown('sales')).map((x) => x.attemptId)).not.toContain(a.attemptId)
  })

  test('a look an hour after the unclear one shows nothing: failed, the amount is free, and half an hour later it is looked for once more', async () => {
    const l = limit('100.00')
    const a = await unknown(refund({ limits: [l] }))
    w.clock.forward(HOUR)
    const r = await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')
    expect(r).toMatchObject({ kind: 'settled', attempt: { state: 'failed', endedBy: 'check', problem: { code: 'not_there' } } })
    expect(r.attempt.lookAt).toEqual(new Date(w.clock.now().getTime() + 30 * MINUTE))
    expect(await used(l)).toBe('0 reserved, 0 spent')
  })

  test('what a call has written down goes on with the next attempt after a look that showed nothing, and not after the system said no', async () => {
    const claim = refund()
    const known = async () => {
      const a = await sent(claim)
      const { memory = null } = a.note as { memory?: unknown }
      return { a, memory }
    }
    const first = await known()
    expect(first.memory).toBeNull()
    await w.ledger.writeDown('finance', first.a.attemptId, { charts: [], made: '{1}' })
    w.clock.forward(30_000 + LATE_ANSWER_MS)
    await w.ledger.saw('finance', first.a.attemptId, NOT_THERE, 'check')
    const second = await known()
    expect(second.memory).toEqual({ charts: [], made: '{1}' })
    await w.ledger.saw('finance', second.a.attemptId, { saw: 'not_happened', code: 'bad_input', message: 'The sheet is closed.' }, 'answer')
    expect((await known()).memory).toBeNull()
  })

  test('the system said that it did it and no look shows it: it stays unknown for a person, whatever the later looks show', async () => {
    const l = limit('100.00')
    const a = await sent(refund({ limits: [l] }))
    await w.ledger.saw('finance', a.attemptId, { saw: 'said_done', output: { refund: 'rf-said' } }, 'answer')
    w.clock.forward(30_000 + LATE_ANSWER_MS)
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'settled', attempt: { state: 'unknown', problem: { code: 'not_shown' } } })
    w.clock.forward(HOUR)
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'same', attempt: { state: 'unknown' } })
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })

  test('an attempt with no look ahead of it gets none from a look that somebody asks for, and a late answer moves no look', async () => {
    const done = await sent(refund())
    await w.ledger.saw('finance', done.attemptId, { saw: 'happened', output: null }, 'check')
    w.clock.forward(HOUR)
    for (const seen of [NOT_THERE, UNCLEAR]) expect((await w.ledger.saw('finance', done.attemptId, seen, 'check')).attempt).toMatchObject({ state: 'done', lookAt: null })

    const failed = await unknown(refund())
    await w.ledger.saw('finance', failed.attemptId, NOT_THERE, 'check')
    const { lookAt } = (await w.ledger.get('finance', failed.attemptId))!
    w.clock.forward(HOUR)
    expect((await w.ledger.saw('finance', failed.attemptId, NOT_THERE, 'answer')).attempt.lookAt).toEqual(lookAt)
    expect(await w.ledger.due('finance')).toContain(failed.attemptId)
  })

  test('an answer that proves nothing ends the wait for an answer, and one that comes late does not begin the time for late answers again', async () => {
    const early = await sent(refund())
    w.clock.forward(10_000)
    expect((await w.ledger.saw('finance', early.attemptId, UNCLEAR, 'answer')).attempt.answerBy).toEqual(w.clock.now())
    const late = await sent(refund())
    w.clock.forward(31_000)
    expect((await w.ledger.saw('finance', late.attemptId, UNCLEAR, 'answer')).attempt).toMatchObject({ state: 'sent', answerBy: late.answerBy })
    // and a look before the end of the wait does not end it
    const looked = await sent(refund())
    w.clock.forward(10_000)
    expect((await w.ledger.saw('finance', looked.attemptId, UNCLEAR, 'check')).attempt).toMatchObject({ state: 'sent', answerBy: looked.answerBy })
  })

  test('a refusal of a repeated call is no proof: the first call may have done it', async () => {
    const a = await sent(refund({ keyIsSent: true }))
    await w.ledger.send('finance', a.attemptId)
    const r = await w.ledger.saw('finance', a.attemptId, { saw: 'not_happened', code: 'already_refunded', message: 'The invoice was refunded already.' }, 'answer')
    expect(r).toMatchObject({ kind: 'same', attempt: { state: 'sent', keyIsSent: false } })
  })

  test('a person answers an unknown result and says what they saw and where', async () => {
    const l = limit('100.00')
    const a = await unknown(refund({ limits: [l] }))
    const settledBy = { actor: { kind: 'person', id: 'p-ivan' } as const, saw: 'List of refunds in Ledgerly: Refund rf-9 of 100 euros from 10:02.' }
    expect(await w.ledger.answer('finance', a.attemptId, said)).toMatchObject({ kind: 'settled', attempt: { state: 'done', endedBy: 'person', settledBy } })
    expect(await used(l)).toBe('0 reserved, 100 spent')
    // the second person sees the first answer
    expect(await w.ledger.answer('finance', a.attemptId, { ...said, person: 'p-dora', saw: 'not_happened' })).toMatchObject({ kind: 'same', attempt: { state: 'done', settledBy } })
  })

  test('two people answer at the same moment, one yes and one no: one answer counts', async () => {
    const l = limit('100.00')
    const a = await unknown(refund({ limits: [l] }))
    const both = await Promise.all((['happened', 'not_happened'] as const).map((saw) => w.ledger.answer('finance', a.attemptId, { ...said, saw })))
    expect(both.map((r) => r.kind).sort()).toEqual(['same', 'settled'])
    expect(both[0]!.attempt.state).toBe(both[1]!.attempt.state)
    expect(await used(l)).toBe(both[0]!.attempt.state === 'done' ? '0 reserved, 100 spent' : '0 reserved, 0 spent')
  })

  test('an answer without a place, a person or words is refused, and one before the result is unknown changes nothing', async () => {
    const a = await unknown(refund())
    for (const gap of ['person', 'where', 'words']) await expect(w.ledger.answer('finance', a.attemptId, { ...said, [gap]: ' ' })).rejects.toThrow('an answer needs')
    const b = await sent(refund())
    expect(await w.ledger.answer('finance', b.attemptId, said)).toMatchObject({ kind: 'same', attempt: { state: 'sent' } })
  })

  test('a person who cannot tell settles nothing: the amounts stay reserved, the system is asked again soon, and the next person can answer', async () => {
    const l = limit('100.00')
    const a = await unknown(refund({ limits: [l] }))
    const { saw: _, ...looked } = said
    const dueBefore = await w.ledger.due('finance')
    expect(dueBefore).not.toContain(a.attemptId)
    expect(await w.ledger.cannotTell('finance', a.attemptId, looked)).toMatchObject({ state: 'unknown', settledBy: null })
    expect(await used(l)).toBe('100 reserved, 0 spent')
    expect(await w.ledger.due('finance')).toContain(a.attemptId)
    for (const gap of ['person', 'where', 'words']) await expect(w.ledger.cannotTell('finance', a.attemptId, { ...looked, [gap]: ' ' })).rejects.toThrow('an answer needs')
    await w.ledger.answer('finance', a.attemptId, said)
    // too late: it is settled
    expect(await w.ledger.cannotTell('finance', a.attemptId, looked)).toBeNull()
    expect(await used(l)).toBe('0 reserved, 100 spent')
  })

  test('20 minutes later it shows that it happened, after a person said "it did not": a loud entry, and the limit counts it', async () => {
    const l = limit('100.00')
    const claim = refund({ limits: [l] })
    const { attemptId } = await unknown(claim)
    await w.ledger.answer('finance', attemptId, { ...said, saw: 'not_happened', words: 'No refund for this invoice.' })
    expect(await used(l)).toBe('0 reserved, 0 spent')
    w.clock.forward(20 * MINUTE)
    const late: Evidence = { saw: 'happened', output: { refund: 'rf-late-7' } }
    expect(await w.ledger.saw('finance', attemptId, late, 'answer')).toMatchObject({
      kind: 'contradiction',
      attempt: { state: 'failed', contradiction: { kind: 'happened_after_all', from: 'answer', message: 'It counted as failed (No refund for this invoice.), and it happened after all.' } },
    })
    expect(await used(l)).toBe('0 reserved, 100 spent')
    // it is said once
    expect((await w.ledger.saw('finance', attemptId, late, 'check')).kind).toBe('same')
    // whoever stands before it over there finds it here, and reads that it counted as not done
    expect(await w.t.store.inArea('finance', (tx) => findActions(tx, { number: 'RF-late-7', limit: 5 }))).toMatchObject([{ id: attemptId, state: 'failed', contradiction: 'happened_after_all' }])
    // nobody can book it a second time with this key
    expect(await w.ledger.claim(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId } })
    expect((await w.ledger.loud('finance')).map((x) => x.attemptId)).toContain(attemptId)
    expect(await w.ledger.noted('finance', attemptId, 'p-olga')).toBe(true)
    expect(await w.ledger.noted('finance', attemptId, 'p-olga')).toBe(false)
    expect((await w.ledger.loud('finance')).map((x) => x.attemptId)).not.toContain(attemptId)
  })

  test('a person said that it happened, and a look shows that it did not: a loud entry, the state stays', async () => {
    const a = await unknown(refund())
    await w.ledger.answer('finance', a.attemptId, said)
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'contradiction', attempt: { state: 'done', contradiction: { kind: 'did_not_happen' } } })
  })

  test('somebody undid it in the business system later: no entry, it was done', async () => {
    const a = await sent(refund())
    await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output: null }, 'answer')
    expect(await w.ledger.saw('finance', a.attemptId, NOT_THERE, 'check')).toMatchObject({ kind: 'same', attempt: { state: 'done', contradiction: null } })
  })

  test('the system did it twice: done, a loud entry, and the limit counts both', async () => {
    const l = limit('100.00')
    const a = await sent(refund({ limits: [l] }))
    await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output: 'rf-1' }, 'answer')
    const twice: Evidence = { saw: 'happened', output: { refunds: [{ id: 'rf-1' }, { id: 'rf-2' }] }, times: 2 }
    expect(await w.ledger.saw('finance', a.attemptId, twice, 'check')).toMatchObject({ kind: 'contradiction', attempt: { state: 'done', output: 'rf-1', contradiction: { kind: 'more_than_once', times: 2 } } })
    expect((await w.ledger.saw('finance', a.attemptId, twice, 'check')).kind).toBe('same')
    expect(await used(l)).toBe('0 reserved, 200 spent')
    // the second one is found too, and that is the one that nobody knew of
    expect(await w.t.store.inArea('finance', (tx) => findActions(tx, { number: 'rf-2', limit: 5 }))).toMatchObject([{ id: a.attemptId, state: 'done', contradiction: 'more_than_once' }])
  })

  test('an output with a null byte, half an emoji, a name such as __proto__ or 5 MB comes back as it was', async () => {
    for (const output of [JSON.parse('{"text":"a\\u0000b\\ud83d","__proto__":{"x":1},"名":[null,true,1.5]}'), { rows: 'x'.repeat(5_000_000) }]) {
      const claim = refund({ input: { output } })
      const a = await sent(claim)
      expect(await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output }, 'answer')).toMatchObject({ kind: 'settled', attempt: { state: 'done' } })
      const kept = (await w.ledger.get('finance', a.attemptId))!
      expect(JSON.stringify([kept.input, kept.output]) === JSON.stringify([{ output }, output])).toBe(true)
      expect((await w.ledger.claim(claim)).kind).toBe('exists')
    }
    const b = await sent(refund())
    await w.ledger.settle('finance', b.attemptId, { state: 'failed', problem: { code: 'x', message: `\0${'long '.repeat(5000)}` } })
    expect((await w.ledger.get('finance', b.attemptId))!.problem!.message.length).toBe(4000)
  })

  test('an answer that cannot be kept does not make a payment unknown, and the text of the error is not kept, because it can quote a value', async () => {
    const noRoom = w.newLedger({ store: { ...w.t.store, keep: () => Promise.reject(new Error('the bucket is full')) } })
    const a = await sent(refund())
    expect(await noRoom.saw('finance', a.attemptId, { saw: 'happened', output: 'x' }, 'answer')).toMatchObject({
      kind: 'settled',
      attempt: { state: 'done', output: null, problem: { code: 'output_not_kept', message: 'It was done. Its answer could not be kept (Error).' } },
    })
  })

  test('the system says that it did it, and that answer cannot be kept: a look that finds the work later does not hide that', async () => {
    const noRoom = w.newLedger({ store: { ...w.t.store, keep: () => Promise.reject(new Error('the bucket is full')) } })
    const a = await sent(refund())
    expect(await noRoom.saw('finance', a.attemptId, { saw: 'said_done', output: { refund: 'rf-1' }, notes: ['booked twice in the list'] }, 'answer')).toMatchObject({ kind: 'same', attempt: { state: 'sent', isAnswered: true, output: null, notes: [] } })
    expect(await w.ledger.saw('finance', a.attemptId, { saw: 'happened', output: { found: 'rf-1' } }, 'check')).toMatchObject({
      kind: 'settled',
      attempt: { state: 'done', output: null, notes: ['booked twice in the list'], problem: { code: 'output_not_kept' } },
    })
  })

  test('is found by the number in its answer, also in one that lies outside of its row, holds what PostgreSQL cannot, or could not be kept', async () => {
    const noRoom = w.newLedger({ store: { ...w.t.store, keep: () => Promise.reject(new Error('the bucket is full')) } })
    const find = (text: string) => w.t.store.inArea('finance', (tx) => searchRuns(tx, { text }))
    const deep = JSON.parse(`{"id":"rf-deep-1","lists":${'['.repeat(20_000)}1${']'.repeat(20_000)}}`) as Json
    const large = { order: { number: 'SO-77001' }, 'bad\0name-1': 'rf-9901', lines: Array.from({ length: 5_000 }, (_, i) => ({ text: 'x'.repeat(40), id: `line-${i}` })), last: 'rf-last-9' }
    for (const [by, output, number] of [
      [w.ledger, { refund: 'rf-small-1' }, 'rf-small-1'],
      [w.ledger, large, 'so-77001'],
      [w.ledger, { refund: 'rf-null-1', text: 'a\0b', half: '4\ud83d' }, 'rf-null-1'],
      [w.ledger, deep, 'rf-deep-1'],
      [noRoom, { refund: 'rf-full-1' }, 'rf-full-1'],
    ] as const) {
      const a = await sent(refund())
      expect(await by.saw('finance', a.attemptId, { saw: 'said_done', output: output as Json }, 'answer')).toMatchObject({ attempt: { state: 'sent', isAnswered: true } })
      // as soon as the system has said it, before a look has shown it
      expect([number, await find(number)]).toEqual([number, [a.scope.runId]])
      await by.saw('finance', a.attemptId, { saw: 'happened', output: { seen: `${number}-looked` } }, 'check')
      // what the system said and what a look read there are two numbers of the same
      for (const one of [number, `${number}-looked`]) expect([one, await find(one)]).toEqual([one, [a.scope.runId]])
      const b = await sent(refund())
      await by.settle('finance', b.attemptId, { state: 'done', output: { ...(output as JsonObject), ref: `${number}-b` } })
      expect([number, await find(`${number}-b`)]).toEqual([number, [b.scope.runId]])
    }
    // its own fields before those of its many lines, and of these only the first ones
    expect([(await find('rf-last-9')).length, (await find('line-1')).length, await find('line-4000')]).toEqual([1, 1, []])
  })

  test('every kind of JSON value comes back as it was', async () => {
    for (const output of [null, true, 0, 'text', '"quoted"', '{"a":1}', [], {}, [[1], { a: null }]]) {
      const a = await sent(refund({ input: { value: output } }))
      await w.ledger.settle('finance', a.attemptId, { state: 'done', output })
      const read = (await w.ledger.get('finance', a.attemptId))!
      expect([read.output, read.input]).toEqual([output, { value: output }])
    }
  })
})

describe('what a stopped process leaves behind', () => {
  test('open names what is not over, the oldest first', async () => {
    const world = await ledgerWorld()
    try {
      const [a, b, c, d] = [refund(), refund(), refund(), refund()]
      const first = claimed(await world.ledger.claim(a))
      world.clock.forward(1)
      const second = claimed(await world.ledger.claim(b))
      await world.ledger.send('finance', second.attemptId)
      world.clock.forward(1)
      for (const [claim, state] of [[c, 'done'], [d, 'unknown']] as const) {
        const x = claimed(await world.ledger.claim(claim))
        await world.ledger.send('finance', x.attemptId)
        await world.ledger.settle('finance', x.attemptId, state === 'done' ? { state, output: null } : { state, problem: { code: 'x', message: 'x' } })
      }
      expect((await world.ledger.open('finance')).map((x) => x.state)).toEqual(['claimed', 'sent', 'unknown'])
      expect((await world.ledger.open('finance'))[0]!.attemptId).toBe(first.attemptId)
      expect(await world.ledger.open('sales')).toEqual([])
    } finally {
      await world.drop()
    }
  })

  test('a claim that nobody sent ends after ten minutes, and its worker cannot send it any more', async () => {
    const l = limit('100.00')
    const a = claimed(await w.ledger.claim(refund({ limits: [l] })))
    w.clock.forward(10 * MINUTE + 1)
    expect(await w.ledger.endStaleClaims('finance', 10 * MINUTE)).toBeGreaterThan(0)
    expect(await w.ledger.get('finance', a.attemptId)).toMatchObject({ state: 'failed', problem: { code: 'never_sent' } })
    expect(await used(l)).toBe('0 reserved, 0 spent')
    await expect(w.ledger.send('finance', a.attemptId)).rejects.toThrow(LedgerRefused)
  })

  test('the old claims are found and ended one after the other: one that is sent in between keeps its key, and one that cannot be ended is named and not counted', async () => {
    const world = await ledgerWorld()
    try {
      const l = limit('100.00')
      const ids: string[] = []
      for (let i = 0; i < 4; i++) {
        ids.push(claimed(await world.ledger.claim(refund({ limits: [l] }))).attemptId)
        world.clock.forward(1)
      }
      world.clock.forward(10 * MINUTE)
      // the last one is young
      ids.push(claimed(await world.ledger.claim(refund())).attemptId)
      const failures: Array<[string, string]> = []
      let looks = 0
      const inArea: typeof world.t.store.inArea = async (...args) => {
        const found = await world.t.store.inArea(...args)
        if (looks++ === 0) await world.ledger.send('finance', ids[1]!)
        return found
      }
      const sweep = world.newLedger({
        store: { ...world.t.store, inArea },
        onChange: async (_, { attempt }) => {
          if (attempt.id === ids[2]) throw new Error('the record is full')
        },
      })
      expect(await sweep.endStaleClaims('finance', 10 * MINUTE, { onFailure: (id, err) => failures.push([id, String(err)]) })).toBe(2)
      expect(await Promise.all(ids.map(async (id) => (await world.ledger.get('finance', id))!.state))).toEqual(['failed', 'sent', 'claimed', 'failed', 'claimed'])
      expect(failures).toEqual([[ids[2]!, 'Error: the record is full']])
      expect((await world.ledger.used('finance', l)).reserved).toBe('200')
    } finally {
      await world.drop()
    }
  })

  test('after a database came back from a backup nobody knows whether an old claim left: it counts as sent, and is looked for at once', async () => {
    const world = await ledgerWorld()
    try {
      const l = limit('100.00')
      const claim = refund({ limits: [l] })
      const { attemptId } = claimed(await world.ledger.claim(claim))
      world.clock.forward(10 * MINUTE + 1)
      expect(await world.ledger.endStaleClaims('finance', 10 * MINUTE, { mayHaveLeft: true })).toBe(1)
      expect(await world.ledger.get('finance', attemptId)).toMatchObject({ state: 'sent', sent: 1, answerBy: world.clock.now(), problem: null })
      expect(await world.ledger.due('finance')).toEqual([attemptId])
      expect((await world.ledger.claim(claim)).kind).toBe('exists')
      expect((await world.ledger.used('finance', l)).reserved).toBe('100')
    } finally {
      await world.drop()
    }
  })
})

describe('the database holds it too', () => {
  test('no other way between the states, whoever writes', async () => {
    const ways: Record<string, string[]> = { claimed: [], sent: ['sent'], done: ['sent', 'done'], failed: ['sent', 'failed'], unknown: ['sent', 'unknown'] }
    for (const from of ATTEMPT_STATES) {
      const possible: string[] = []
      for (const to of ATTEMPT_STATES) {
        if (from === to) continue
        const a = claimed(await w.ledger.claim(refund()))
        const move = (state: string) => w.sql`update action_attempts set state = ${state}, sent_at = now(), ended_at = case when ${state} in ('done', 'failed') then now() end where id = ${a.attemptId}`.execute()
        for (const step of ways[from]!) await move(step)
        const refused = await move(to).then(() => null, String)
        if (refused === null) possible.push(to)
        else expect(refused).toContain('an attempt cannot go from')
      }
      expect([from, ...possible.sort()]).toEqual([from, ...[...ATTEMPT_WAYS[from]].sort()])
    }
  })

  test('an attempt begins as claimed, and its key and input stay', async () => {
    const a = await sent(refund())
    await expect(w.sql`update action_attempts set key = 'x' where id = ${a.attemptId}`.execute()).rejects.toThrow('cannot be changed')
    await expect(w.sql`insert into action_attempts select (jsonb_populate_record(t, jsonb_build_object('id', 'another', 'key', 'y'))).* from action_attempts t where id = ${a.attemptId}`.execute()).rejects.toThrow('begins as claimed')
  })

  test('the record of a change is written with it or not at all', async () => {
    const strict = w.newLedger({
      onChange: async (_, change) => {
        if (change.what === 'ended') throw new Error('the record is full')
      },
    })
    const l = limit('100.00')
    const a = await sent(refund({ limits: [l] }))
    await expect(strict.settle('finance', a.attemptId, { state: 'done', output: null })).rejects.toThrow('the record is full')
    expect((await w.ledger.get('finance', a.attemptId))!.state).toBe('sent')
    expect(await used(l)).toBe('100 reserved, 0 spent')
  })

  test('each change is told once, with the attempt as it is after it; what changes nothing is not told', async () => {
    const told: string[] = []
    const teller = w.newLedger({
      onChange: async (_, change) => {
        told.push(`${change.what} ${change.attempt.state} ${change.attempt.sent}`)
      },
    })
    const claim = refund({ keyIsSent: true })
    const { attemptId } = claimed(await teller.claim(claim, { note: { place: 'step-2' } }))
    await teller.claim(claim)
    await teller.send('finance', attemptId, { answerWithinMs: 30_000 })
    await teller.send('finance', attemptId, { answerWithinMs: 30_000 })
    await teller.saw('finance', attemptId, UNCLEAR, 'check')
    w.clock.forward(30_000 + LATE_ANSWER_MS)
    await teller.saw('finance', attemptId, UNCLEAR, 'check')
    const { saw: _, ...looked } = said
    await teller.cannotTell('finance', attemptId, looked)
    await teller.answer('finance', attemptId, { ...said, saw: 'not_happened' })
    await teller.answer('finance', attemptId, said)
    for (let i = 0; i < 2; i++) await teller.saw('finance', attemptId, { saw: 'happened', output: 'rf-1' }, 'check')
    expect(told).toEqual(['claimed claimed 0', 'sent sent 1', 'sent sent 2', 'ended unknown 2', 'looked_for unknown 2', 'ended failed 2', 'contradicted failed 2'])
    // the note is for whoever goes on with it, from the first moment to the last
    expect((await w.ledger.get('finance', attemptId))!.note).toEqual({ place: 'step-2' })
  })
})

describe('a look at a key without taking it', () => {
  test('free, there, there with another input, free again after a proven failure', async () => {
    const claim = refund()
    expect(await w.ledger.find(claim)).toBeNull()
    const r = await w.ledger.claim(claim)
    if (r.kind !== 'claimed') throw new Error(r.kind)
    expect(await w.ledger.find(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId: r.attempt.attemptId } })
    expect(await w.ledger.find({ ...claim, input: { ...claim.input, amount: '1.00' } })).toMatchObject({ kind: 'key_reused' })
    expect(await w.ledger.find({ ...claim, scope: { ...claim.scope, areaId: 'sales' } })).toBeNull()
    await w.ledger.settle('finance', r.attempt.attemptId, { state: 'failed', problem: { code: 'never_sent', message: 'x' } })
    expect(await w.ledger.find(claim)).toBeNull()
  })
})

describe('taking an action back', () => {
  const booked = async () => {
    const r = await w.ledger.claim(refund())
    if (r.kind !== 'claimed') throw new Error(r.kind)
    await w.ledger.send('finance', r.attempt.attemptId)
    return w.ledger.settle('finance', r.attempt.attemptId, { state: 'done', output: null })
  }

  test('both attempts know each other, and a second one gets the first, also at the same moment and with another key', async () => {
    const first = await booked()
    expect(await w.ledger.undoOf('finance', first.attemptId)).toBeNull()
    const all = await Promise.all(Array.from({ length: 10 }, () => w.ledger.claim(refund({ actionId: 'cancel-refund' }), { undoes: first.attemptId })))
    const claimed = all.filter((r) => r.kind === 'claimed')
    expect(claimed).toHaveLength(1)
    const undo = claimed[0]!.attempt as { attemptId: string }
    for (const r of all) expect(r).toMatchObject({ attempt: { attemptId: undo.attemptId, undoes: first.attemptId } })
    expect(await w.ledger.undoOf('finance', first.attemptId)).toMatchObject({ attemptId: undo.attemptId })
  })

  test('one that failed took nothing back, so the next one may try', async () => {
    const first = await booked()
    const r = await w.ledger.claim(refund({ actionId: 'cancel-refund' }), { undoes: first.attemptId })
    if (r.kind !== 'claimed') throw new Error(r.kind)
    await w.ledger.settle('finance', r.attempt.attemptId, { state: 'failed', problem: { code: 'never_sent', message: 'x' } })
    expect(await w.ledger.undoOf('finance', first.attemptId)).toBeNull()
    expect(await w.ledger.claim(refund({ actionId: 'cancel-refund' }), { undoes: first.attemptId })).toMatchObject({ kind: 'claimed' })
  })

  test('an attempt of another area cannot be taken back', async () => {
    const first = await booked()
    await expect(w.ledger.claim(refund({ actionId: 'cancel-refund' }, 'sales'), { undoes: first.attemptId })).rejects.toThrow()
  })
})
