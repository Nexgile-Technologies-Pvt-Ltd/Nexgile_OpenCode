/** What the ledger knows of a number that reads like one that was done (`reads-alike.ts`): which attempts count, and for how long it stays known (END-5). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Attempt, Claim, ClaimResult } from '../../contracts/index.ts'
import { findAttemptsReadAs } from '../../store/index.ts'
import { readsMoreThan } from '../../store/testing/history.ts'
import type { LedgerAttempt } from '../types.ts'
import { ledgerWorld, MINUTE, refund, type LedgerWorld } from './db.ts'

let w: LedgerWorld
beforeAll(async () => {
  w = await ledgerWorld()
})
afterAll(() => w.drop())

/** Money that goes out for this number. `agreed`: the attempt to which a person has said that this is another one. */
const pays = (number: string, change: Partial<Claim> = {}, agreed: string | null = null, areaId = 'finance'): Claim => ({ ...refund({ key: [number], input: { invoiceId: number, amount: '100.00' }, ...change }, areaId), readsAlike: { key: [number], agreed } })
const claimed = (r: ClaimResult): Attempt => {
  if (r.kind !== 'claimed') throw new Error(`expected a claim, got ${JSON.stringify(r)}`)
  return r.attempt
}
async function sent(claim: Claim): Promise<LedgerAttempt> {
  const { attemptId } = claimed(await w.ledger.claim(claim))
  return w.ledger.send(claim.scope.areaId, attemptId, { answerWithinMs: 30_000 })
}
const done = async (claim: Claim): Promise<string> => {
  const { attemptId } = await sent(claim)
  await w.ledger.saw(claim.scope.areaId, attemptId, { saw: 'happened', output: { refund: 'rf' } }, 'answer')
  return attemptId
}

describe('which attempts count', () => {
  test('one that is at work, sent, or done. Whoever was shown it may go on, and the next one is asked for the newest', async () => {
    const first = claimed(await w.ledger.claim(pays('RE-100-07')))
    expect(await w.ledger.claim(pays('RE 1OO 07'))).toMatchObject({ kind: 'reads_alike', attempt: { attemptId: first.attemptId, state: 'claimed' } })
    await w.ledger.send('finance', first.attemptId, { answerWithinMs: 30_000 })
    expect(await w.ledger.claim(pays('RE 1OO 07'))).toMatchObject({ kind: 'reads_alike', attempt: { state: 'sent' } })
    await w.ledger.saw('finance', first.attemptId, { saw: 'happened', output: { refund: 'rf' } }, 'answer')
    expect(await w.ledger.find(pays('RE 1OO 07'))).toMatchObject({ kind: 'reads_alike', attempt: { state: 'done' } })
    w.clock.forward(MINUTE)
    const second = claimed(await w.ledger.claim(pays('RE 1OO 07', {}, first.attemptId)))
    // a yes that was given for the first one says nothing about the second one
    expect(await w.ledger.claim(pays('re/100/07', {}, first.attemptId))).toMatchObject({ kind: 'reads_alike', attempt: { attemptId: second.attemptId } })
  })

  test('the same number is the same as ever, and not one that reads alike', async () => {
    const first = await done(pays('RE-200-07'))
    expect(await w.ledger.claim(pays('RE-200-07'))).toMatchObject({ kind: 'exists', attempt: { attemptId: first } })
    expect(await w.ledger.claim(pays('RE-200-07', { input: { invoiceId: 'RE-200-07', amount: '90.00' } }))).toMatchObject({ kind: 'key_reused' })
  })

  test('another area, another action, and whoever does not ask for it', async () => {
    await done(pays('RE-300-07'))
    claimed(await w.ledger.claim(pays('RE 300 07', {}, null, 'sales')))
    claimed(await w.ledger.claim(pays('RE 300 07', { actionId: 'remind' })))
    const { readsAlike: _, ...asBefore } = pays('re-300-07')
    claimed(await w.ledger.claim(asBefore))
  })

  test('one that failed does not count, until it shows that it happened after all', async () => {
    const claim = pays('RE-400-07')
    const { attemptId } = await sent(claim)
    await w.ledger.saw('finance', attemptId, { saw: 'not_happened', code: 'refused', message: 'No such invoice.' }, 'answer')
    expect(await w.ledger.find(pays('RE 400 07'))).toBeNull()
    await w.ledger.saw('finance', attemptId, { saw: 'happened', output: { refund: 'rf-late' } }, 'answer')
    expect(await w.ledger.claim(pays('RE 400 07'))).toMatchObject({ kind: 'reads_alike', attempt: { attemptId, state: 'failed', contradiction: { kind: 'happened_after_all' } } })
  })
})

describe('a package that tells the work by its case, and the case by the number', () => {
  let count = 0
  /** A case that began with this number, and the refund of it, with the key of the package. */
  const caseOf = async (number: string, keyOf: (caseId: string) => string[], workflow = 'refund'): Promise<Claim> => {
    const caseId = Bun.randomUUIDv7()
    await w.sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) values ('finance', ${caseId}, 'refunds', ${workflow}, ${number}, 'run-finance', now(), now())`
    const { scope } = refund()
    return pays(number, { scope: { ...scope, caseId }, requestKey: `case/${++count}`, key: keyOf(caseId) })
  }
  const ask = (claim: Claim) => w.ledger.claim({ ...claim, readsAlike: { key: claim.key, agreed: null } })

  test('another spelling is another case there, and a person is asked all the same. They read the number, and not the id of the case', async () => {
    for (const [at, keyOf] of [(id: string) => [id], (id: string) => [id, 'cus-7'], (id: string) => ['refund', id]].entries()) {
      const first = claimed(await ask(await caseOf(`RE-70${at}-07`, keyOf)))
      const second = await ask(await caseOf(`RE 7O${at} 07`, keyOf))
      expect(second).toMatchObject({ kind: 'reads_alike', attempt: { attemptId: first.attemptId, key: keyOf(`RE-70${at}-07`) } })
      // another number is other work
      claimed(await ask(await caseOf(`RE-70${at}-08`, keyOf)))
    }
  })

  test('the same number in a case of another workflow is other work for the package, and nobody is asked', async () => {
    const keyOf = (id: string) => [id, 'RE-800-07']
    claimed(await ask(await caseOf('RE-800-07', keyOf)))
    claimed(await ask(await caseOf('RE-800-07', keyOf, 'refund-by-hand')))
    // and cases that no number names are never the same one
    for (let i = 0; i < 20; i++) claimed(await ask(await caseOf(Bun.randomUUIDv7(), keyOf)))
  })

  test('two spellings in one case', async () => {
    const claim = await caseOf('a-talk', (id) => [id, 'RE-900-07'])
    claimed(await ask(claim))
    expect(await ask({ ...claim, requestKey: 'second', key: [claim.key[0]!, 'RE 900 07'] })).toMatchObject({ kind: 'reads_alike', attempt: { key: ['a-talk', 'RE-900-07'] } })
  })

  test('once the values of the first case are gone, nobody can tell whether it was the same number, so nobody is asked', async () => {
    const claim = await caseOf('RE-910-07', (id) => [id])
    const { attemptId } = claimed(await ask(claim))
    await w.ledger.send('finance', attemptId, { answerWithinMs: 30_000 })
    await w.ledger.saw('finance', attemptId, { saw: 'happened', output: {} }, 'answer')
    expect((await ask(await caseOf('RE 910 07', (id) => [id]))).kind).toBe('reads_alike')
    await w.sql`update action_attempts set input = '{}', input_canonical = '', input_digest = '', input_size = null, key_fields = '[]', output = null where id = ${attemptId}`
    claimed(await ask(await caseOf('RE-91O-07', (id) => [id])))
  })
})

describe('how long it stays known', () => {
  test('after the values of the case are deleted too. Nobody reads the number any more, and not from the digest either', async () => {
    const { scope } = refund({}, 'sales')
    const first = await done(pays('RE-500-07', { scope: { ...scope, runId: 'run-sales-2' } }))
    await w.sql`select empty_run_values('sales', array['run-sales-2'])`
    const found = await w.ledger.claim(pays('RE 500 07', {}, null, 'sales'))
    expect(found).toMatchObject({ kind: 'reads_alike', attempt: { attemptId: first, key: [] } })
    expect(JSON.stringify(await w.sql`select * from action_attempts where id = ${first}`)).not.toContain('500')
  })

  test('with a new key of the Runtime, as long as the one before it is still there', async () => {
    const [old, next] = [new Uint8Array(32).fill(1), new Uint8Array(32).fill(2)]
    const first = claimed(await w.newLedger({ keys: { current: 'old', keys: new Map([['old', old]]) } }).claim(pays('RE-600-07')))
    const both = w.newLedger({ keys: { current: 'next', keys: new Map([['next', next], ['old', old]]) } })
    expect(await both.claim(pays('RE 600 07'))).toMatchObject({ kind: 'reads_alike', attempt: { attemptId: first.attemptId } })
    claimed(await w.newLedger({ keys: { current: 'next', keys: new Map([['next', next]]) } }).claim(pays('RE/600/07')))
  })
})

test('the look reads a handful of rows, also with very many payments and before PostgreSQL has numbers of the table', async () => {
  const { sql } = w
  await sql`alter table action_attempts set (autovacuum_enabled = false)`
  await sql`alter table action_attempts disable trigger action_attempts_way`
  await sql`
    insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, settled_by, claimed_at, sent_at, ended_at, reads_as)
    select 'finance', 'many-' || i, 'run-finance', 'many/' || i, 'many', 'key-' || i, md5(i::text) || md5(i::text), case when i % 5 = 0 then 'failed' else 'done' end, 1, 'answer', at, at, at, 'reads-' || i % 2500
    from generate_series(1, 5000) i cross join lateral (select '2026-01-01'::timestamptz + i * interval '1 minute' as at) t`
  await sql`alter table action_attempts enable trigger action_attempts_way`
  await sql`delete from pg_statistic where starelid = 'action_attempts'::regclass`
  const find = (digests: string[], keys: string[]) => w.t.store.inArea('finance', (tx) => findAttemptsReadAs(tx, 'many', { digests, keys }))
  const reads = await readsMoreThan(20, { owner: sql, store: w.t.store, connections: 20, calls: 30 }, async () => {
    for (let i = 0; i < 30; i++) expect(await find([`other-${i}`, `reads-${i * 5 + 1}`], [`key-${i * 5 + 1}`])).toMatchObject([{ id: `many-${i * 5 + 2501}` }])
  })
  expect(reads).toEqual({})
  // the newest first, and none that failed
  expect((await find(['reads-7'], [])).map(({ id }) => id)).toEqual(['many-2507', 'many-7'])
  expect(await find(['reads-10'], [])).toEqual([])
}, 60_000)
