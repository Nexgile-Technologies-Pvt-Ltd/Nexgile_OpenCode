import { expect } from 'bun:test'
import { type Actor, ATTEMPT_STATES, type Attempt, type AttemptState, type Claim, type ClaimResult, type Ledger, type LimitUse, type RunScope, type Settlement } from '../contracts/index.ts'
import { type Case, rejection, runCases } from './cases.ts'

/** A ledger and what a test needs beside it. */
export interface LedgerRig {
  /** After `restart` it is another one. */
  readonly ledger: Ledger
  /** Two runs of one area with two cases, and a run of another area. */
  readonly scopes: { one: RunScope; two: RunScope; elsewhere: RunScope }
  /** Sets the clock of the ledger. */
  setTime(time: string): void
  /** Another ledger on what the first one has kept. */
  restart(): Promise<void>
  close(): Promise<void>
}
export type MakeLedger = () => Promise<LedgerRig>

const problem = { code: 'made_up', message: 'Made up for a test.' }
const ivan: Actor = { kind: 'person', id: 'ivan' }
const saw = { actor: ivan, saw: 'The list of refunds in the finance system shows it.' }
const ends: Record<Settlement['state'], Settlement> = {
  done: { state: 'done', output: { refund: 'rf-1', note: 'gebucht 😀' } },
  failed: { state: 'failed', problem },
  unknown: { state: 'unknown', problem },
}

let number = 0
/** A claim with a key that no other test has. */
const claimOf = (scope: RunScope, change: Partial<Claim> = {}): Claim => {
  const key = `invoice-${++number}`
  return { scope, requestKey: `book/${number}`, actionId: 'book-refund', key: [key], input: { invoice: key, amount: '100.00' }, keyIsSent: false, limits: [], ...change }
}
const limitOf = (amount: string, max: string, change: Partial<LimitUse> = {}): LimitUse => ({ counter: `refunds-${number + 1}`, amount, max, currency: 'EUR', per: 'day', timeZone: 'Europe/Berlin', ...change })

const claimed = (result: ClaimResult): Attempt => {
  if (result.kind !== 'claimed') throw new Error(`It should have been claimed: ${JSON.stringify(result)}`)
  return result.attempt
}

async function scene(make: MakeLedger, play: (rig: LedgerRig, area: string) => Promise<void>): Promise<void> {
  const rig = await make()
  try {
    rig.setTime('2027-03-10T09:00:00.000Z')
    await play(rig, rig.scopes.one.areaId)
  } finally {
    await rig.close()
  }
}

/** An attempt in one state. */
async function attemptIn(rig: LedgerRig, state: AttemptState, change: Partial<Claim> = {}): Promise<Attempt> {
  const claim = claimOf(rig.scopes.one, change)
  const { areaId } = claim.scope
  const attempt = claimed(await rig.ledger.claim(claim))
  if (state === 'claimed') return attempt
  const sent = await rig.ledger.send(areaId, attempt.attemptId)
  return state === 'sent' ? sent : rig.ledger.settle(areaId, attempt.attemptId, ends[state])
}

/** Whether a counter still takes an amount. Asking takes it. */
const takes = async (rig: LedgerRig, use: LimitUse): Promise<string> => {
  const result = await rig.ledger.claim(claimOf(rig.scopes.one, { limits: [use] }))
  return result.kind === 'over_limit' ? `over_limit, ${Number(result.left)} left` : result.kind
}

/** What every ledger has to do. */
export const ledgerCases: ReadonlyArray<Case<MakeLedger>> = [
  {
    name: 'a claim gives an attempt that did not leave yet',
    run: make =>
      scene(make, async (rig, area) => {
        const claim = claimOf(rig.scopes.one, { key: ['R-1', 'Zürich'] })
        const attempt = claimed(await rig.ledger.claim(claim))
        const time = '2027-03-10T09:00:00.000Z'
        expect(attempt).toMatchObject({ scope: claim.scope, requestKey: claim.requestKey, actionId: 'book-refund', key: ['R-1', 'Zürich'], state: 'claimed', sent: 0, output: null, problem: null, settledBy: null, claimedAt: time, changedAt: time })
        expect(await rig.ledger.get(area, attempt.attemptId)).toEqual(attempt)
      }),
  },
  {
    name: 'the same key and input again give the first attempt, whatever became of it, and reserve nothing more',
    run: make =>
      scene(make, async (rig, area) => {
        const limit = limitOf('100.00', '250.00')
        const claim = claimOf(rig.scopes.one, { limits: [limit] })
        const { attemptId } = claimed(await rig.ledger.claim(claim))
        const again = async () => {
          const result = await rig.ledger.claim({ ...claim, scope: rig.scopes.two, requestKey: 'another' })
          return result.kind === 'exists' && result.attempt.attemptId === attemptId ? result.attempt.state : result
        }
        expect(await again()).toBe('claimed')
        await rig.ledger.send(area, attemptId)
        expect(await again()).toBe('sent')
        await rig.ledger.settle(area, attemptId, ends.unknown)
        expect(await again()).toBe('unknown')
        await rig.ledger.settle(area, attemptId, ends.done, saw)
        expect(await rig.ledger.claim(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId, state: 'done', output: { refund: 'rf-1', note: 'gebucht 😀' } } })
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await takes(rig, limit)).toBe('over_limit, 50 left')
      }),
  },
  {
    name: 'the order of the fields of an input makes no other input',
    run: make =>
      scene(make, async rig => {
        const claim = claimOf(rig.scopes.one, { input: { a: 1, b: { c: 2, d: [1, 2] } } })
        claimed(await rig.ledger.claim(claim))
        expect((await rig.ledger.claim({ ...claim, input: { b: { d: [1, 2], c: 2 }, a: 1 } })).kind).toBe('exists')
        expect((await rig.ledger.claim({ ...claim, input: { a: 1, b: { c: 2, d: [2, 1] } } })).kind).toBe('key_reused')
      }),
  },
  {
    name: 'the same key with another input is refused, and nothing is reserved for it',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '200.00')
        const claim = claimOf(rig.scopes.one, { limits: [limit] })
        const { attemptId } = claimed(await rig.ledger.claim(claim))
        expect(await rig.ledger.claim({ ...claim, input: { amount: '99.00' } })).toMatchObject({ kind: 'key_reused', attempt: { attemptId } })
        expect(await takes(rig, limit)).toBe('claimed')
      }),
  },
  {
    name: 'a key belongs to one area and one action, and its parts are not glued together',
    run: make =>
      scene(make, async rig => {
        const claim = claimOf(rig.scopes.one, { key: ['a', 'bc'] })
        claimed(await rig.ledger.claim(claim))
        claimed(await rig.ledger.claim({ ...claim, key: ['ab', 'c'] }))
        claimed(await rig.ledger.claim({ ...claim, key: ['abc'] }))
        claimed(await rig.ledger.claim({ ...claim, actionId: 'send-letter' }))
        claimed(await rig.ledger.claim({ ...claim, scope: rig.scopes.elsewhere }))
        expect((await rig.ledger.claim(claim)).kind).toBe('exists')
      }),
  },
  {
    name: 'a key without a value is an error and claims nothing',
    run: make =>
      scene(make, async (rig, area) => {
        for (const key of [[], [''], ['R-1', ' ']]) await rejection(rig.ledger.claim(claimOf(rig.scopes.one, { key })))
        expect(await rig.ledger.open(area)).toEqual([])
      }),
  },
  {
    name: 'of 20 claims of one key at the same moment, one gets it',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '200.00')
        const claim = claimOf(rig.scopes.one, { limits: [limit] })
        const results = await Promise.all(Array.from({ length: 20 }, () => rig.ledger.claim(claim)))
        expect(results.map(({ kind }): string => kind).sort()).toEqual(['claimed', ...Array.from({ length: 19 }, () => 'exists')])
        expect(new Set(results.map(result => 'attempt' in result && result.attempt.attemptId)).size).toBe(1)
        expect(await takes(rig, limit)).toBe('claimed')
      }),
  },
  {
    name: 'of 20 requests of 100 against a limit of 500 at the same moment, exactly 5 are reserved',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '500')
        const results = await Promise.all(Array.from({ length: 20 }, () => rig.ledger.claim(claimOf(rig.scopes.one, { limits: [limit] }))))
        expect(results.filter(({ kind }) => kind === 'claimed')).toHaveLength(5)
        for (const result of results.filter(({ kind }) => kind !== 'claimed')) expect(result).toEqual({ kind: 'over_limit', counter: limit.counter, left: '0' })
      }),
  },
  {
    name: 'when one of two limits is in the way, neither is used and the key stays free',
    run: make =>
      scene(make, async rig => {
        const wide = limitOf('100.00', '150.00', { counter: `wide-${number}` })
        const narrow = limitOf('100.00', '99.99', { counter: `narrow-${number}` })
        for (const limits of [[wide, narrow], [narrow, wide]]) {
          const claim = claimOf(rig.scopes.one, { limits })
          expect(await rig.ledger.claim(claim)).toEqual({ kind: 'over_limit', counter: narrow.counter, left: '99.99' })
        }
        const claim = claimOf(rig.scopes.one, { limits: [wide, { ...narrow, max: '100.00' }] })
        claimed(await rig.ledger.claim(claim))
      }),
  },
  {
    name: 'amounts are exact, 0 is one, and more than the whole limit is never reserved',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('0.1', '0.3')
        for (const [amount, result] of [['0.31', 'over_limit, 0.3 left'], ['0.1', 'claimed'], ['0.2', 'claimed'], ['0.000001', 'over_limit, 0 left'], ['0', 'claimed'], ['0.00', 'claimed']] as const) expect(await takes(rig, { ...limit, amount })).toBe(result)
      }),
  },
  {
    name: 'a negative amount and one that is none are refused, and so is another currency than the counter has',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '500.00')
        for (const amount of ['-1', '1e3', '1,000.00', '', 'NaN', ' 5', '٥']) expect(await rig.ledger.claim(claimOf(rig.scopes.one, { limits: [{ ...limit, amount }] }))).toMatchObject({ kind: 'refused', code: 'bad_amount' })
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await rig.ledger.claim(claimOf(rig.scopes.one, { limits: [{ ...limit, currency: 'USD' }] }))).toMatchObject({ kind: 'refused', code: 'other_currency' })
        expect(await takes(rig, { ...limit, amount: '400.00' })).toBe('claimed')
      }),
  },
  {
    name: 'a proven failure gives its amount back; what was done or is unknown keeps it',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '300.00')
        for (const state of ['done', 'unknown', 'failed'] as const) await attemptIn(rig, state, { limits: [limit] })
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
      }),
  },
  {
    name: 'an unknown attempt that turns out as failed gives its amount back, and as done it keeps it',
    run: make =>
      scene(make, async (rig, area) => {
        const limit = limitOf('100.00', '200.00')
        const [first, second] = [await attemptIn(rig, 'unknown', { limits: [limit] }), await attemptIn(rig, 'unknown', { limits: [limit] })]
        await rig.ledger.settle(area, first.attemptId, ends.done, saw)
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
        await rig.ledger.settle(area, second.attemptId, ends.failed, saw)
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
      }),
  },
  {
    name: 'a call that never left ends as failed, and gives its key and its amount back',
    run: make =>
      scene(make, async (rig, area) => {
        const limit = limitOf('100.00', '100.00')
        const claim = claimOf(rig.scopes.one, { limits: [limit] })
        const first = claimed(await rig.ledger.claim(claim))
        expect(await rig.ledger.settle(area, first.attemptId, ends.failed)).toMatchObject({ state: 'failed', sent: 0, problem })
        const second = claimed(await rig.ledger.claim(claim))
        expect(second.attemptId).not.toBe(first.attemptId)
        // Another input is no other work any more, because the first one did not happen
        await rig.ledger.settle(area, second.attemptId, ends.failed)
        claimed(await rig.ledger.claim({ ...claim, input: { amount: '50.00' } }))
      }),
  },
  {
    name: 'a call is sent once, and again only when the system knows its key',
    run: make =>
      scene(make, async (rig, area) => {
        const once = await attemptIn(rig, 'sent')
        expect(once).toMatchObject({ state: 'sent', sent: 1 })
        expect((await rejection(rig.ledger.send(area, once.attemptId))).name).toBe('LedgerRefused')
        expect((await rig.ledger.get(area, once.attemptId))!.sent).toBe(1)
        const again = await attemptIn(rig, 'sent', { keyIsSent: true })
        expect(await rig.ledger.send(area, again.attemptId)).toMatchObject({ state: 'sent', sent: 2 })
        const { attemptId } = await attemptIn(rig, 'claimed')
        const both = await Promise.allSettled([1, 2].map(() => rig.ledger.send(area, attemptId)))
        expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected'])
      }),
  },
  {
    name: 'an attempt takes only the ways that the interface names',
    run: make =>
      scene(make, async (rig, area) => {
        const ways: Record<AttemptState, AttemptState[]> = { claimed: ['sent', 'failed'], sent: ['done', 'failed', 'unknown'], unknown: ['done', 'failed'], done: [], failed: [] }
        for (const from of ATTEMPT_STATES)
          for (const to of ATTEMPT_STATES) {
            if (to === 'claimed' || to === from) continue
            const { attemptId } = await attemptIn(rig, from)
            const step = to === 'sent' ? rig.ledger.send(area, attemptId) : rig.ledger.settle(area, attemptId, ends[to], from === 'unknown' ? saw : undefined)
            const isTaken = await step.then(
              ({ state }) => state === to,
              (error: Error) => (expect({ from, to, name: error.name }).toEqual({ from, to, name: 'LedgerRefused' }), false),
            )
            expect({ from, to, isTaken }).toEqual({ from, to, isTaken: ways[from].includes(to) })
            expect((await rig.ledger.get(area, attemptId))!.state).toBe(isTaken ? to : from)
          }
      }),
  },
  {
    name: 'the same end again changes nothing, and another end is refused',
    run: make =>
      scene(make, async (rig, area) => {
        const first = await attemptIn(rig, 'done')
        rig.setTime('2027-03-10T10:00:00.000Z')
        expect(await rig.ledger.settle(area, first.attemptId, { state: 'done', output: 'another' })).toEqual(first)
        expect((await rejection(rig.ledger.settle(area, first.attemptId, ends.failed, saw))).name).toBe('LedgerRefused')
        expect(await rig.ledger.get(area, first.attemptId)).toEqual(first)
      }),
  },
  {
    name: 'an unknown attempt ends only with somebody who says what they saw',
    run: make =>
      scene(make, async (rig, area) => {
        const { attemptId, problem: why } = await attemptIn(rig, 'unknown')
        expect(why).toEqual(problem)
        expect((await rejection(rig.ledger.settle(area, attemptId, ends.done))).name).toBe('LedgerRefused')
        expect(await rig.ledger.settle(area, attemptId, ends.done, saw)).toMatchObject({ state: 'done', settledBy: saw })
      }),
  },
  {
    name: 'an attempt belongs to its area: nobody else reads, sends or ends it',
    run: make =>
      scene(make, async (rig, area) => {
        const { attemptId } = await attemptIn(rig, 'claimed')
        const other = rig.scopes.elsewhere.areaId
        expect(await rig.ledger.get(other, attemptId)).toBeNull()
        await rejection(rig.ledger.send(other, attemptId))
        await rejection(rig.ledger.settle(other, attemptId, ends.failed))
        expect((await rig.ledger.get(area, attemptId))!.state).toBe('claimed')
        expect(await rig.ledger.open(other)).toEqual([])
      }),
  },
  {
    name: 'the open attempts are those that are not over, the oldest first, also after a restart',
    run: make =>
      scene(make, async (rig, area) => {
        const open: string[] = []
        for (const [at, state] of (['unknown', 'done', 'sent', 'failed', 'claimed'] as const).entries()) {
          rig.setTime(`2027-03-10T09:0${at}:00.000Z`)
          const { attemptId } = await attemptIn(rig, state)
          if (state !== 'done' && state !== 'failed') open.push(attemptId)
        }
        expect((await rig.ledger.open(area)).map(({ attemptId }) => attemptId)).toEqual(open)
        await rig.restart()
        const after = await rig.ledger.open(area)
        expect(after.map(({ attemptId, state }) => [attemptId, state])).toEqual([[open[0]!, 'unknown'], [open[1]!, 'sent'], [open[2]!, 'claimed']])
      }),
  },
  {
    name: 'after a restart the keys are taken, the amounts are reserved, and a sent call is not sent again',
    run: make =>
      scene(make, async (rig, area) => {
        const limit = limitOf('100.00', '150.00')
        const claim = claimOf(rig.scopes.one, { limits: [limit] })
        const { attemptId } = claimed(await rig.ledger.claim(claim))
        await rig.ledger.send(area, attemptId)
        await rig.restart()
        expect(await rig.ledger.claim(claim)).toMatchObject({ kind: 'exists', attempt: { attemptId, state: 'sent', sent: 1 } })
        expect(await takes(rig, limit)).toBe('over_limit, 50 left')
        expect((await rejection(rig.ledger.send(area, attemptId))).name).toBe('LedgerRefused')
      }),
  },
  {
    name: 'a day begins at midnight in the time zone of the area, and a new window is empty',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '100.00')
        rig.setTime('2027-03-10T22:59:59.000Z')
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
        rig.setTime('2027-03-10T23:00:00.000Z')
        expect(await takes(rig, limit)).toBe('claimed')
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
      }),
  },
  {
    name: 'a limit for a case counts for the case as long as it lives, and each case for itself',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '100.00', { per: 'case' })
        const claimFor = async (scope: RunScope) => (await rig.ledger.claim(claimOf(scope, { limits: [limit] }))).kind
        expect(await claimFor(rig.scopes.one)).toBe('claimed')
        rig.setTime('2028-03-10T09:00:00.000Z')
        expect(await claimFor(rig.scopes.one)).toBe('over_limit')
        expect(await claimFor(rig.scopes.two)).toBe('claimed')
      }),
  },
  {
    name: 'an attempt gives its amount back to the window it was taken from',
    run: make =>
      scene(make, async (rig, area) => {
        const limit = limitOf('100.00', '100.00')
        const { attemptId } = await attemptIn(rig, 'unknown', { limits: [limit] })
        rig.setTime('2027-03-11T09:00:00.000Z')
        expect(await takes(rig, limit)).toBe('claimed')
        await rig.ledger.settle(area, attemptId, ends.failed, saw)
        expect(await takes(rig, limit)).toBe('over_limit, 0 left')
      }),
  },
  {
    name: 'a limit that was lowered below what is used refuses new requests and changes nothing else',
    run: make =>
      scene(make, async rig => {
        const limit = limitOf('100.00', '500.00')
        await attemptIn(rig, 'done', { limits: [{ ...limit, amount: '300.00' }] })
        expect(await takes(rig, { ...limit, max: '200.00' })).toBe('over_limit, 0 left')
        expect(await takes(rig, limit)).toBe('claimed')
      }),
  },
]

/** Registers the tests of every ledger. Call it in a `describe`. */
export const ledgerTests = (make: MakeLedger): void => runCases(ledgerCases, make)
