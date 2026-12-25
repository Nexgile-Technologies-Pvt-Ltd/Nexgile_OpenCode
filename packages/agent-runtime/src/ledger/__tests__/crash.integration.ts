/**
 * A process is killed between each pair of states of an attempt, against real PostgreSQL and the made-up finance system
 * over HTTP. Then either the same step of the run is done again by a new process, or nobody does it and the sweep finds
 * what was left. After both, the ledger says what is true.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startFakeBusiness, type FakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { AttemptState, Claim, Clock } from '../../contracts/index.ts'
import { sweepArea } from '../resolve.ts'
import { ledgerWorld, limit, MINUTE, refund, type LedgerWorld } from './db.ts'
import { addInvoice, ledgerlyTools, refundsOf } from './ledgerly.ts'
import { STOPS, type Order, type Stop } from './stopped-process.ts'

let w: LedgerWorld
let business: FakeBusiness
beforeAll(async () => {
  ;[w, business] = await Promise.all([ledgerWorld(), startFakeBusiness({ port: 0 })])
})
afterAll(async () => {
  await business?.stop()
  await w?.drop()
})

/** `speed`: how much faster than real the clock runs. At 7200 the five minutes for a late answer are 42 ms. */
async function book(claim: Claim, stopAt: Stop | null, now = w.clock.at, speed = 7200): Promise<{ killed: boolean; said: { kind: string; state: string } | null }> {
  const order: Order = { databaseUrl: w.t.ownerUrl, folder: w.t.folder, ledgerlyUrl: business.urls.ledgerly, claim, now, speed: stopAt ? 1 : speed, stopAt }
  const child = Bun.spawn([process.execPath, `${import.meta.dir}/stopped-process.ts`], { stdin: new Blob([JSON.stringify(order)]), stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (child.signalCode === 'SIGKILL') return { killed: true, said: null }
  if (child.exitCode !== 0) throw new Error(`the process ended with ${child.exitCode}: ${err.slice(-2000)}`)
  return { killed: false, said: JSON.parse(out) as { kind: string; state: string } }
}

type End = [state: AttemptState | null, booked: number]
/** What is there after the kill, and after the sweep when nobody does the step again. */
const LEFT: Record<Stop, { state: AttemptState | null; booked: number; sweepWithKey: End; sweepWithoutKey: End }> = {
  in_claim: { state: null, booked: 0, sweepWithKey: [null, 0], sweepWithoutKey: [null, 0] },
  after_claim: { state: 'claimed', booked: 0, sweepWithKey: ['failed', 0], sweepWithoutKey: ['failed', 0] },
  in_send: { state: 'claimed', booked: 0, sweepWithKey: ['failed', 0], sweepWithoutKey: ['failed', 0] },
  // the system knows the key, so the call is made again. Without a key nobody dares to, and the looks prove that nothing happened
  after_send: { state: 'sent', booked: 0, sweepWithKey: ['done', 1], sweepWithoutKey: ['failed', 0] },
  during_call: { state: 'sent', booked: 1, sweepWithKey: ['done', 1], sweepWithoutKey: ['done', 1] },
  after_call: { state: 'sent', booked: 1, sweepWithKey: ['done', 1], sweepWithoutKey: ['done', 1] },
  in_settle: { state: 'sent', booked: 1, sweepWithKey: ['done', 1], sweepWithoutKey: ['done', 1] },
  after_settle: { state: 'done', booked: 1, sweepWithKey: ['done', 1], sweepWithoutKey: ['done', 1] },
}

for (const keyIsSent of [true, false]) {
  describe(`killed on the way, ${keyIsSent ? 'the system knows the key' : 'the system knows no key'}`, () => {
    for (const stopAt of STOPS) {
      const left = LEFT[stopAt]
      const prepare = async () => {
        const invoiceId = await addInvoice(business.urls.ledgerly)
        const l = limit('100.00')
        const claim = refund({ keyIsSent, limits: [l], input: { invoiceId, amount: '100.00' } })
        if (stopAt === 'during_call') business.fault({ fault: 'slow', ms: 5_000, path: keyIsSent ? '/refunds' : invoiceId, method: 'POST' })
        expect(await book(claim, stopAt)).toEqual({ killed: true, said: null })
        business.clearFaults()
        const booked = async () => (await refundsOf(business.urls.ledgerly, invoiceId)).length
        const [row] = await w.sql`select id, state from action_attempts where key_fields = ${claim.key as string[]}::jsonb`
        expect([row?.state ?? null, await booked()]).toEqual([left.state, left.booked])
        return { claim, l, booked, id: row?.id as string | undefined }
      }

      test(`${stopAt}, then the step is done again: booked once, and the ledger knows it`, async () => {
        const { claim, l, booked } = await prepare()
        const again = await book(claim, null, w.clock.at + 1_000)
        expect(again).toEqual({ killed: false, said: { kind: left.state === null ? 'claimed' : 'exists', state: again.said!.state } })
        const isNeverSent = stopAt === 'after_send' && !keyIsSent
        expect([again.said!.state, await booked()]).toEqual(isNeverSent ? ['failed', 0] : ['done', 1])
        expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '0', spent: isNeverSent ? '0' : '100' })
        // and once more: the step gets the same answer, and nothing is called
        if (!isNeverSent) {
          const calls = business.calls.length
          expect((await book(claim, null, w.clock.at + 2_000)).said).toEqual({ kind: 'exists', state: 'done' })
          expect(business.calls.length).toBe(calls)
        }
      }, 30_000)

      test(`${stopAt}, then only the sweep: the ledger ends with what is true`, async () => {
        const { l, booked, id } = await prepare()
        const at = w.clock.at
        let later = 0
        const clock: Clock = { now: () => new Date(at + later), waitUntil: async () => {} }
        const ledger = w.newLedger({ now: clock.now })
        for (const minutes of [0, 1, 7, 12]) {
          later = minutes * MINUTE
          await sweepArea(ledger, 'finance', async (a) => (a.attemptId === id ? ledgerlyTools(business.urls.ledgerly) : null), { clock, signal: new AbortController().signal, answerWithinMs: 30_000, patienceMs: 0 })
        }
        const [state, count] = keyIsSent ? left.sweepWithKey : left.sweepWithoutKey
        expect([id === undefined ? null : (await w.ledger.get('finance', id))!.state, await booked()]).toEqual([state, count])
        expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '0', spent: count === 1 ? '100' : '0' })
      }, 30_000)
    }
  })
}

describe('the faults of the made-up finance system, over HTTP', () => {
  const run = async (keyIsSent: boolean, fault: Parameters<FakeBusiness['fault']>[0] | null, times = 1) => {
    const invoiceId = await addInvoice(business.urls.ledgerly)
    if (fault) business.fault({ ...fault, times, method: 'POST' })
    const l = limit('100.00')
    const { said } = await book(refund({ keyIsSent, limits: [l], input: { invoiceId, amount: '100.00' } }), null, undefined, fault?.fault === 'late' ? 200 : undefined)
    business.clearFaults()
    business.settle()
    const booked = (await refundsOf(business.urls.ledgerly, invoiceId)).length
    const used = await w.ledger.used('finance', l)
    return [said!.state, booked, Number(used.spent), Number(used.reserved)]
  }
  for (const [name, fault, withKey, withoutKey] of [
    ['no fault', null, ['done', 1, 100, 0], ['done', 1, 100, 0]],
    ['lost_answer', { fault: 'lost_answer' }, ['done', 1, 100, 0], ['done', 1, 100, 0]],
    ['late', { fault: 'late', after_ms: 20 }, ['done', 1, 100, 0], ['done', 1, 100, 0]],
    ['error_500', { fault: 'error_500' }, ['done', 1, 100, 0], ['failed', 0, 0, 0]],
    ['limit_429', { fault: 'limit_429' }, ['done', 1, 100, 0], ['failed', 0, 0, 0]],
    ['wrong_shape', { fault: 'wrong_shape' }, ['done', 1, 100, 0], ['done', 1, 100, 0]],
    ['broken JSON', { fault: 'wrong_shape', as: 'broken_json' }, ['done', 1, 100, 0], ['done', 1, 100, 0]],
  ] as const) {
    test(`${name}, with a key: ${withKey.join(', ')}`, async () => {
      expect(await run(true, fault)).toEqual([...withKey])
    }, 30_000)
    test(`${name}, without a key: ${withoutKey.join(', ')}`, async () => {
      expect(await run(false, fault)).toEqual([...withoutKey])
    }, 30_000)
  }

  test('three times 500 with a key: a proven failure, and nothing is booked', async () => {
    expect(await run(true, { fault: 'error_500' }, 3)).toEqual(['failed', 0, 0, 0])
  }, 30_000)

  test('twice, on the route without a key: done, and the next look says that it was two', async () => {
    const invoiceId = await addInvoice(business.urls.ledgerly)
    business.fault({ fault: 'twice', method: 'POST' })
    const l = limit('100.00')
    const claim = refund({ limits: [l], input: { invoiceId, amount: '100.00' } })
    expect((await book(claim, null)).said).toEqual({ kind: 'claimed', state: 'done' })
    expect(await refundsOf(business.urls.ledgerly, invoiceId)).toHaveLength(2)
    const found = await w.ledger.claim(claim)
    if (found.kind !== 'exists') throw new Error(found.kind)
    const a = (await w.ledger.get('finance', found.attempt.attemptId))!
    expect(await w.ledger.saw('finance', a.attemptId, await ledgerlyTools(business.urls.ledgerly).look(a, new AbortController().signal), 'check')).toMatchObject({ kind: 'contradiction', attempt: { contradiction: { kind: 'more_than_once', times: 2 } } })
    expect(await w.ledger.used('finance', l)).toMatchObject({ spent: '200' })
  }, 30_000)
})
