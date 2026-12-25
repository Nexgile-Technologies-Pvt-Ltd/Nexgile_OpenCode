/** All actions of an agent meet in the counters of its limits. Whoever counts in one of them keeps the others waiting as short as possible (#1441). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { appendRunEvent, findForgottenAttempt, holdRunRecord } from '../../store/index.ts'
import { readsMoreThan } from '../../store/testing/history.ts'
import { ledgerWorld, limit, refund, type LedgerWorld } from './db.ts'

let w: LedgerWorld
beforeAll(async () => {
  w = await ledgerWorld()
})
afterAll(async () => {
  await w?.drop()
})

const claimed = async (claim: Parameters<LedgerWorld['ledger']['claim']>[0], ledger = w.ledger) => {
  const result = await ledger.claim(claim)
  if (result.kind !== 'claimed') throw new Error(JSON.stringify(result))
  return result.attempt.attemptId
}

/** A ledger whose record of a run takes until `release`, and `reached` says when one is there. */
function slowRecord(at: 'claimed' | 'ended') {
  const reached = Promise.withResolvers<void>()
  const free = Promise.withResolvers<void>()
  const ledger = w.newLedger({
    onChange: async (_tx, { what }) => {
      if (what !== at) return
      reached.resolve()
      await free.promise
    },
  })
  return { ledger, reached: reached.promise, release: free.resolve }
}

const soon = async <T>(work: Promise<T>): Promise<T | 'kept waiting'> => Promise.race([work, Bun.sleep(5_000).then(() => 'kept waiting' as const)])

test('while the record of one run takes its time, others reserve and settle in the same limit', async () => {
  const l = limit('100.00')
  const first = await claimed(refund({ limits: [l] }))
  const second = await claimed(refund({ limits: [l] }))
  await w.ledger.send('finance', first)
  await w.ledger.send('finance', second)

  const asks = slowRecord('claimed')
  const held = claimed(refund({ limits: [l] }), asks.ledger)
  await asks.reached
  const ends = slowRecord('ended')
  const heldEnd = ends.ledger.saw('finance', first, { saw: 'happened', output: {} }, 'answer')
  await ends.reached

  expect(await soon(claimed(refund({ limits: [l] })))).not.toBe('kept waiting')
  expect(await soon(w.ledger.saw('finance', second, { saw: 'happened', output: {} }, 'answer'))).not.toBe('kept waiting')
  expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '200', spent: '100' })
  asks.release()
  ends.release()
  await Promise.all([held, heldEnd])
  expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '200', spent: '200' })
})

test('a claim over the limit leaves nothing: no attempt, no word in the record, no amount in its other limit', async () => {
  const wide = limit('100.00')
  const full = limit('100.00', { max: '50.00' })
  const event = { at: w.clock.now(), type: 'action.asked', v: 1, actor: { kind: 'system' }, releaseDigest: 'a'.repeat(64), details: { inline: {} }, digest: 'b'.repeat(64) } as const
  const ledger = w.newLedger({ onChange: async (tx, { attempt }) => void (await appendRunEvent(tx, attempt.runId, `asked ${attempt.id}`, () => event)) })
  const claim = refund({ limits: [wide, full] })
  expect(await ledger.claim(claim)).toEqual({ kind: 'over_limit', counter: full.counter, left: '50' })
  expect((await w.sql`select id from action_attempts where case_id = ${claim.scope.caseId}`).length).toBe(0)
  expect((await w.sql`select number from run_events where run_id = 'run-finance'`).length).toBe(0)
  expect(await w.ledger.used('finance', wide)).toMatchObject({ reserved: '0', spent: '0' })
  // the key is free: the same work goes through when the limit allows it
  await claimed({ ...claim, limits: [wide] }, ledger)
  expect((await w.sql`select number from run_events where run_id = 'run-finance'`).length).toBe(1)
})

test('claims and ends of two runs in three shared limits, at once and in any order: nobody waits for ever, and every amount is counted', async () => {
  const limits = [limit('1.00', { max: '100000.00' }), limit('1.00', { max: '100000.00' }), limit('1.00', { max: '100000.00', per: 'week' })]
  // as the real record: the row of the run is held until the end of the transaction
  const ledger = w.newLedger({
    onChange: async (tx, { attempt }) => {
      await holdRunRecord(tx, attempt.runId)
      await Bun.sleep(Math.random() * 3)
    },
  })
  await Promise.all(
    Array.from({ length: 300 }, async (_, i) => {
      const claim = refund({ limits: i % 2 ? limits : limits.toReversed() })
      const id = await claimed({ ...claim, scope: { ...claim.scope, runId: i % 4 < 2 ? 'run-finance' : 'run-finance-2' } }, ledger)
      await ledger.send('finance', id)
      await ledger.saw('finance', id, i % 3 === 0 ? { saw: 'not_happened', code: 'http_422', message: 'The invoice is locked.' } : { saw: 'happened', output: {} }, 'answer')
    }),
  )
  for (const l of limits) expect(await w.ledger.used('finance', l)).toMatchObject({ reserved: '0', spent: '200' })
}, 60_000)

test('the look for keys of forgotten cases reads a handful of rows, also before PostgreSQL has numbers of the table', async () => {
  const { sql } = w
  await sql`alter table action_attempts set (autovacuum_enabled = false)`
  await sql`alter table action_attempts disable trigger action_attempts_way`
  await sql`
    insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, settled_by, claimed_at, sent_at, ended_at, contradiction)
    select 'finance', 'many-' || i, 'run-finance', 'many/' || i, 'many', 'key-' || i, md5(i::text) || md5(i::text), case when i % 5 = 0 then 'failed' else 'done' end, 1, 'answer', at, at, at,
      case when i % 10 = 0 then '{"kind": "happened_after_all"}'::jsonb end
    from generate_series(1, 5000) i cross join lateral (select '2026-01-01'::timestamptz + i * interval '1 minute' as at) t`
  await sql`alter table action_attempts enable trigger action_attempts_way`
  await sql`delete from pg_statistic where starelid = 'action_attempts'::regclass`
  const find = (...keys: string[]) => w.t.store.inArea('finance', (tx) => findForgottenAttempt(tx, 'many', keys))
  const reads = await readsMoreThan(20, { owner: sql, store: w.t.store, connections: 20, calls: 30 }, async () => {
    for (let i = 0; i < 30; i++) expect(await find(`other-${i}`, `another-${i}`)).toBeNull()
  })
  expect(reads).toEqual({})
  // the newest one of all names, whether it holds its key or failed and happened after all. One that failed and did not happen holds nothing
  expect((await find('key-7', 'key-3'))?.id).toBe('many-7')
  expect((await find('key-3', 'key-10'))?.id).toBe('many-10')
  expect((await find('key-11', 'key-10'))?.id).toBe('many-11')
  expect((await find('key-5', 'key-3'))?.id).toBe('many-3')
  expect(await find('key-5')).toBeNull()
  expect(await find()).toBeNull()
}, 60_000)
