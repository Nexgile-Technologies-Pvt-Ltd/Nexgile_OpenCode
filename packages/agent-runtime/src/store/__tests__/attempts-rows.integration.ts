/**
 * Which attempts a question to the store means. Beside one attempt that it means stand others that differ in one thing each: when a condition
 * of the question was lost, one of them would be found too. For money, that is a refund that waits for nothing, or goes out twice.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { type AreaTx, type AttemptList, endLooksAtFailures, listAttempts, listPlainKeys, noteAttempt, takeMemoryOver, wentOutBefore } from '../index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
let runId: string
let otherRun: string
beforeAll(async () => {
  t = await createTestStore()
  owner = new SQL(t.ownerUrl, { max: 1 })
  const releaseId = await addTestRelease(t.store, 'finance')
  runId = await addTestRun(t.store, 'finance', { releaseId })
  otherRun = await addTestRun(t.store, 'finance', { releaseId })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const hour = (n: number) => new Date(Date.UTC(2026, 11, 4, n))
/** A refund that went out, and of which a look said at ten o'clock that nothing came of it. */
const FAILED = { action: 'book-refund', key: 'invoice 1', state: 'failed', sends: 1, settled_by: 'check', looks: 3, look_at: null as Date | null, claimed_at: hour(9), ended_at: hour(10) as Date | null, contradiction: null as string | null, noted_by: null as string | null, run: 'one' as 'one' | 'other' }
type Row = typeof FAILED

async function attempts(rows: Record<string, Partial<Row>>): Promise<void> {
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    for (const [id, change] of Object.entries(rows)) {
      const row = { ...FAILED, ...change }
      await sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, settled_by, looks, look_at, claimed_at, sent_at, ended_at, contradiction, noted_by, noted_at)
        values ('finance', ${id}, ${row.run === 'one' ? runId : otherRun}, ${id}, ${row.action}, ${row.key}, 'd', ${row.state}, ${row.sends}, ${row.settled_by}, ${row.looks}, ${row.look_at}, ${row.claimed_at}, ${row.sends > 0 ? row.claimed_at : null}, ${row.ended_at}, ${row.contradiction}::text::jsonb, ${row.noted_by}, ${row.noted_by ? row.claimed_at : null})`
    }
  })
}
beforeEach(async () => {
  await owner`delete from action_attempts`
})
const inFinance = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)

describe('whether another attempt with the key went out before', () => {
  const asked = () => inFinance((tx) => wentOutBefore(tx, { action: 'book-refund', keys: ['invoice 1', 'old name of invoice 1'], id: 'new' }, { since: hour(9), looks: 2, unseenSince: hour(1) }))

  test.each<[string, Partial<Row>]>([
    ['with the key', {}],
    ['with another name of the key', { key: 'old name of invoice 1' }],
    ['a person said so', { settled_by: 'person' }],
    ['long ago, and looked at too seldom since', { ended_at: hour(2), looks: 1 }],
  ])('yes: %s', async (_, change) => {
    await attempts({ before: change })
    expect(await asked()).toBe(true)
  })

  test.each<[string, Record<string, Partial<Row>>]>([
    ['nothing was there', {}],
    ['it was another action', { before: { action: 'send-letter' } }],
    ['it was for another invoice', { before: { key: 'invoice 2' } }],
    ['it is done', { before: { state: 'done' } }],
    ['it is the attempt itself', { new: {} }],
    ['it never went out', { before: { sends: 0 } }],
    ['the business system itself said no', { before: { settled_by: 'answer' } }],
    ['long ago, and looked at often enough since', { before: { ended_at: hour(2), looks: 2 } }],
    ['so long ago that nobody looks any more', { before: { ended_at: hour(0), looks: 0 } }],
  ])('no: %s', async (_, rows) => {
    await attempts(rows)
    expect(await asked()).toBe(false)
  })
})

describe('whether an attempt goes on with what the one before has written down', () => {
  /** Beside `before` stands the new attempt, of the same request. */
  async function taken(rows: Record<string, Partial<Row>>, more: { request_key?: string; input_canonical?: string; case_id?: string; note?: string } = {}): Promise<unknown> {
    await attempts({ ...rows, new: { state: 'claimed', sends: 0, claimed_at: hour(11), ended_at: null, settled_by: null as never } })
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update action_attempts set request_key = 'refund', input_canonical = 'i', note = case when id = 'new' then '{"asked":"i"}'::jsonb else jsonb_build_object('memory', jsonb_build_object('of', id)) end`
      const { request_key = 'refund', input_canonical = 'i', case_id = null, note } = more
      await sql`update action_attempts set request_key = ${request_key}, input_canonical = ${input_canonical}, case_id = coalesce(${case_id}, (select case_id from action_attempts where id = 'new')), note = coalesce(${note ?? null}::text::jsonb, note) where id = 'before'`
    })
    const attempt = await inFinance((tx) => takeMemoryOver(tx, 'new', hour(10)))
    const [{ note }] = (await owner`select note from action_attempts where id = 'new'`) as [{ note: { asked: string; memory?: unknown } }]
    // whoever asks gets the row as it stands now
    expect<unknown>(attempt?.note ?? { asked: 'i' }).toEqual(note)
    return note.memory ?? null
  }

  test.each<[string, Partial<Row>, Parameters<typeof taken>[1]]>([
    ['of the same request, however long ago', { ended_at: hour(0) }, {}],
    ['a person said so', { settled_by: 'person' }, {}],
    ['of another run, a moment ago', { run: 'other', ended_at: hour(11) }, {}],
    ['of another step, a moment ago', { ended_at: hour(11) }, { request_key: 'again' }],
  ])('yes: %s', async (_, change, more) => {
    expect(await taken({ before: change }, more)).toEqual({ of: 'before' })
  })

  test.each<[string, Record<string, Partial<Row>>, Parameters<typeof taken>[1]]>([
    ['there is none', {}, {}],
    ['it was another action', { before: { action: 'send-letter' } }, {}],
    ['it was for another invoice', { before: { key: 'invoice 2' } }, {}],
    ['it never went out', { before: { sends: 0 } }, {}],
    ['the business system itself said no', { before: { settled_by: 'answer' } }, {}],
    ['of another run, long ago', { before: { run: 'other' } }, {}],
    ['of another step, long ago', { before: {} }, { request_key: 'again' }],
    ['with another input', { before: {} }, { input_canonical: 'j' }],
    ['nothing was written down', { before: {} }, { note: '{}' }],
    ['only the last one counts, and to that the system said no', { older: { claimed_at: hour(8) }, before: { settled_by: 'answer' } }, {}],
  ])('no: %s', async (_, rows, more) => {
    expect(await taken(rows, more)).toBeNull()
  })

  test('no: of another case, although the key is the same', async () => {
    const [{ case_id: other }] = (await owner`select case_id from runs where id = ${otherRun}`) as [{ case_id: string }]
    expect(await taken({ before: {} }, { case_id: other })).toBeNull()
  })

  test('of several the last one, and one that is out already keeps what it has', async () => {
    expect(await taken({ older: { claimed_at: hour(8) }, before: {} })).toEqual({ of: 'before' })
    await owner`delete from action_attempts`
    await attempts({ before: {}, new: { state: 'sent', claimed_at: hour(11), ended_at: null } })
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update action_attempts set request_key = 'refund', note = '{"memory":{}}'`
      await sql`update action_attempts set note = '{}' where id = 'new'`
    })
    expect(await inFinance((tx) => takeMemoryOver(tx, 'new', hour(0)))).toBeNull()
  })
})

test('the looks at failures with the key end, and no others', async () => {
  const later = { look_at: hour(12) }
  await attempts({ meant: later, 'meant too': later, 'another action': { ...later, action: 'send-letter' }, 'another key': { ...later, key: 'invoice 2' }, 'not known yet': { ...later, state: 'unknown', ended_at: null } })
  expect(await inFinance((tx) => endLooksAtFailures(tx, 'book-refund', 'invoice 1'))).toBe(false)
  const left = (await owner`select id from action_attempts where look_at is not null order by id`) as Array<{ id: string }>
  expect(left.map(({ id }) => id)).toEqual(['another action', 'another key', 'not known yet'])
})

test('it says whether a failure with the key has written something down, which the new attempt could go on with', async () => {
  await attempts({ meant: {}, 'another key': { key: 'invoice 2' } })
  const has = async (id: string, change: object) => {
    await owner.begin(async (sql) => {
      await sql`set local session_replication_role = replica`
      await sql`update action_attempts set note = '{"memory":{"chart":"c-1"}}', sends = 1, settled_by = 'check' where id = ${id}`
      if (Object.keys(change).length > 0) await sql`update action_attempts set ${sql(change)} where id = ${id}`
    })
    return inFinance((tx) => endLooksAtFailures(tx, 'book-refund', 'invoice 1'))
  }
  expect(await has('another key', {})).toBe(false)
  expect(await has('meant', { settled_by: 'answer' })).toBe(false)
  expect(await has('meant', { sends: 0 })).toBe(false)
  expect(await has('meant', { note: {} })).toBe(false)
  expect(await has('meant', {})).toBe(true)
})

describe('the lists of attempts', () => {
  const ROWS: Record<string, Partial<Row>> = {
    claimed: { state: 'claimed', sends: 0, claimed_at: hour(1), ended_at: null },
    'claimed just now': { state: 'claimed', sends: 0, claimed_at: hour(8), ended_at: null },
    sent: { state: 'sent', claimed_at: hour(2), look_at: hour(3), ended_at: null },
    unknown: { state: 'unknown', claimed_at: hour(3), look_at: hour(4), ended_at: null },
    'unknown, a look later': { state: 'unknown', claimed_at: hour(4), look_at: hour(9), ended_at: null },
    done: { state: 'done', claimed_at: hour(5) },
    loud: { state: 'done', claimed_at: hour(6), contradiction: '{}' },
    'loud and noted': { state: 'done', claimed_at: hour(7), contradiction: '{}', noted_by: 'mia' },
    'of another run': { state: 'done', claimed_at: hour(0), run: 'other' },
  }

  test.each<[AttemptList['list'], Partial<{ at: Date }>, string[]]>([
    ['run', {}, ['claimed', 'sent', 'unknown', 'unknown, a look later', 'done', 'loud', 'loud and noted', 'claimed just now']],
    ['open', {}, ['claimed', 'sent', 'unknown', 'unknown, a look later', 'claimed just now']],
    ['unknown', {}, ['unknown', 'unknown, a look later']],
    ['loud', {}, ['loud']],
    ['due', { at: hour(4) }, ['sent', 'unknown']],
    ['never_sent', { at: hour(8) }, ['claimed']],
  ])('%s, the oldest first', async (list, more, ids) => {
    // each its own key: two that are open cannot have the same one
    await attempts(Object.fromEntries(Object.entries(ROWS).map(([id, row]) => [id, { ...row, key: id }])))
    const ofList = (limit?: number) => inFinance(async (tx) => (await listAttempts(tx, { list, runId, ...more } as AttemptList, limit)).map(({ id }) => id))
    expect(await ofList()).toEqual(ids)
    expect(await ofList(1)).toEqual(ids.slice(0, 1))
  })

  test('all that are open or of a run, and of the others 100 at a time', async () => {
    await attempts(Object.fromEntries(Array.from({ length: 101 }, (_, n) => [`unknown ${n}`, { state: 'unknown', key: `invoice ${n}`, ended_at: null }])))
    const count = (which: AttemptList) => inFinance(async (tx) => (await listAttempts(tx, which)).length)
    expect(await Promise.all([count({ list: 'open' }), count({ list: 'run', runId }), count({ list: 'unknown' })])).toEqual([101, 101, 100])
  })

  test('a person takes note of one that is loud, once, and of no other', async () => {
    await attempts({ loud: { contradiction: '{}' }, 'loud too': { contradiction: '{}' }, quiet: {} })
    const note = (id: string, by: string) => inFinance((tx) => noteAttempt(tx, id, by, hour(11)))
    expect([await note('loud', 'mia'), await note('loud', 'noah'), await note('quiet', 'mia')]).toEqual([true, false, false])
    expect(Array.from(await owner`select id, noted_by from action_attempts order by id`)).toEqual([{ id: 'loud', noted_by: 'mia' }, { id: 'loud too', noted_by: null }, { id: 'quiet', noted_by: null }])
  })

  test('the plain keys of some runs: not those of others, and not those whose values are gone', async () => {
    await attempts({ mine: { key: 'invoice 1' }, gone: { key: 'forgotten:1' }, other: { key: 'invoice 2', run: 'other' } })
    expect(await inFinance((tx) => listPlainKeys(tx, [runId]))).toEqual([{ id: 'mine', key: 'invoice 1' }])
    expect((await inFinance((tx) => listPlainKeys(tx, [runId, otherRun]))).map(({ id }) => id)).toEqual(['mine', 'other'])
  })
})
