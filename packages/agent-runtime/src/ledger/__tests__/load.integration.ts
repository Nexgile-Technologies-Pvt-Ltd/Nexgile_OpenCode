/**
 * GTW-3: 200 requests at the same moment against one limit, and the time of a claim in a ledger with many attempts.
 * `LEDGER_ROUNDS` (3) and `LEDGER_ATTEMPTS` (100,000) make them as large as the issue asks: 100 and 1,000,000.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { FolderObjects, openStore, PROGRAM_ROLE, type Store } from '../../store/index.ts'
import { PostgresLedger } from '../ledger.ts'
import { ledgerWorld, limit, refund, type LedgerWorld } from './db.ts'

const ROUNDS = Number(process.env.LEDGER_ROUNDS ?? 3)
const ATTEMPTS = Number(process.env.LEDGER_ATTEMPTS ?? 100_000)

let w: LedgerWorld
/** Four Runtimes with ten connections each. */
let stores: Store[]
let ledgers: PostgresLedger[]
beforeAll(async () => {
  w = await ledgerWorld()
  stores = await Promise.all(Array.from({ length: 4 }, () => openStore({ url: w.t.ownerUrl, objects: new FolderObjects(w.t.folder), allowOwner: true, connections: 10, acquireTimeoutMs: 60_000 })))
  ledgers = stores.map((store) => new PostgresLedger({ store, now: w.clock.now }))
})
afterAll(async () => {
  await Promise.all((stores ?? []).map((store) => store.close()))
  await w?.drop()
})

test(`200 requests of 100 euros at once against a limit of 5,000: exactly 50 are reserved, ${ROUNDS} times in a row`, async () => {
  const seen: string[] = []
  const started = performance.now()
  for (let round = 0; round < ROUNDS; round++) {
    const l = limit('100.00')
    const results = await Promise.all(Array.from({ length: 200 }, (_, i) => ledgers[i % ledgers.length]!.claim(refund({ limits: [l] }))))
    const claimed = results.filter((r) => r.kind === 'claimed').length
    const over = results.filter((r) => r.kind === 'over_limit' && r.left === '0' && r.counter === l.counter).length
    const { reserved, spent } = await w.ledger.used('finance', l)
    const [rows] = await w.sql`select count(*)::int as n, sum(r.amount)::text as sum from limit_reservations r join limit_counters c on c.area_id = r.area_id and c.id = r.counter_id where c.limit_id = ${l.counter}`
    seen.push(`${claimed} claimed, ${over} over the limit, ${reserved} reserved, ${spent} spent, ${rows.n} rows of ${Number(rows.sum)}`)
  }
  console.log(`[load] ${ROUNDS} rounds of 200 requests from ${ledgers.length} programs: ${((performance.now() - started) / ROUNDS).toFixed(0)} ms for each round`)
  expect(new Set(seen)).toEqual(new Set(['50 claimed, 150 over the limit, 5000 reserved, 0 spent, 50 rows of 5000']))
}, 600_000)

test(`a reservation in under 10 ms with ${ATTEMPTS.toLocaleString('en')} attempts in the ledger`, async () => {
  // 90 of 100 are done, 6 failed, 3 are open and 1 is unknown; each reserved an amount in one of the days of some years
  const sql = w.sql
  const started = performance.now()
  await sql`alter table action_attempts disable trigger action_attempts_way`
  await sql`insert into limit_counters (area_id, id, limit_id, "window", currency, spent) select 'finance', 'old-' || i, 'old', 'day:' || i, 'EUR', 1000 from generate_series(0, 1999) i`
  await sql`
    insert into action_attempts (area_id, id, run_id, request_key, action, key, key_fields, input, input_digest, input_canonical, state, sends, settled_by, error, claimed_at, sent_at, answer_by, changed_at, ended_at, look_at)
    select 'finance', 'old-' || i, 'run-finance', 'step/' || i, 'book-refund', md5(i::text) || md5((-i)::text), jsonb_build_array('case-' || i), jsonb_build_object('invoiceId', 'inv-' || i, 'amount', '100.00'), md5(i::text), '',
      s.state, 1, case when s.state in ('done', 'failed') then 'answer' end, case when s.state in ('failed', 'unknown') then '{"code": "http_500", "message": "HTTP 500"}'::jsonb end,
      t.at, t.at, t.at, t.at, case when s.state in ('done', 'failed') then t.at end, case when s.state in ('sent', 'unknown') then ${new Date(w.clock.at + 86_400_000)}::timestamptz end
    from generate_series(1, ${ATTEMPTS}::int) i
      cross join lateral (select case when i % 100 < 90 then 'done' when i % 100 < 96 then 'failed' when i % 100 < 99 then 'sent' else 'unknown' end as state) s
      cross join lateral (select '2024-01-01'::timestamptz + i * interval '1 minute' as at) t`
  await sql`
    insert into limit_reservations (area_id, attempt_id, counter_id, amount, state, reserved_at, ended_at)
    select area_id, id, 'old-' || (substr(id, 5)::int % 2000), 100, case state when 'done' then 'spent' when 'failed' then 'released' else 'reserved' end, claimed_at, ended_at from action_attempts where id like 'old-%'`
  await sql`alter table action_attempts enable trigger action_attempts_way`
  await sql`analyze`
  console.log(`[load] ${ATTEMPTS.toLocaleString('en')} attempts were written in ${((performance.now() - started) / 1000).toFixed(1)} s`)

  const times = { claim: [] as number[], send: [] as number[], done: [] as number[], due: [] as number[] }
  const timed = async <T>(list: number[], work: () => Promise<T>): Promise<T> => {
    const from = performance.now()
    const value = await work()
    list.push(performance.now() - from)
    return value
  }
  const l = limit('1.00')
  const perCase = limit('1.00', { per: 'case' })
  for (let i = 0; i < 300; i++) {
    const r = await timed(times.claim, () => w.ledger.claim(refund({ limits: [l, perCase] })))
    if (r.kind !== 'claimed') throw new Error(r.kind)
    await timed(times.send, () => w.ledger.send('finance', r.attempt.attemptId))
    await timed(times.done, () => w.ledger.saw('finance', r.attempt.attemptId, { saw: 'happened', output: { refund: 'rf-1' } }, 'answer'))
    if (i % 10 === 0) await timed(times.due, () => w.ledger.due('finance'))
  }
  const middle: Record<string, number> = {}
  for (const [name, list] of Object.entries(times)) {
    list.sort((a, b) => a - b)
    middle[name] = list[Math.floor(list.length / 2)]!
    console.log(`[load] ${name}: ${middle[name]!.toFixed(1)} ms in the middle, ${list[Math.floor(list.length * 0.95)]!.toFixed(1)} ms for 95 of 100, ${list.at(-1)!.toFixed(1)} ms at most`)
  }
  expect(middle.claim!).toBeLessThan(10)

  // no query of a claim reads through the table
  const plans = await sql.begin(async (tx) => {
    await tx`select set_config('role', ${PROGRAM_ROLE}, true), set_config('agent_runtime.area_id', 'finance', true)`
    return [
      await tx`explain select id from action_attempts where area_id = 'finance' and action = 'book-refund' and key = 'x' and state <> 'failed'`,
      await tx`explain select id from action_attempts where area_id = 'finance' and action = 'book-refund' and key = 'x' and state = 'failed' and contradiction is not null`,
    ]
  })
  for (const plan of plans) expect(JSON.stringify(plan)).not.toContain('Seq Scan')
}, 600_000)
