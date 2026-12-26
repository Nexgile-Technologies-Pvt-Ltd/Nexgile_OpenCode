/**
 * One run with 20,000 steps, such as with an `each`. What a single step asks for costs the same as in a short run: PostgreSQL finds the few
 * rows that it needs by their keys, and does not go through all rows of the run. Else each step takes longer than the one before.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import * as store from '../index.ts'
import { addHistory, readsInside } from '../testing/history.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

const STEPS = 20_000
/** Rows of one table, or entries of one index. */
const MOST = 100
/** After five times, PostgreSQL can take one plan for all values from then on. */
const TIMES = 8
const at = new Date('2026-12-04T10:00:00Z')
/** One in the middle, and one that is still open. */
const [STEP, OPEN] = ['look/5000', `look/${STEPS}`]

let t: TestStore
let owner: SQL
let runId: string
beforeAll(async () => {
  // one connection, so that it is the same one each time
  t = await createTestStore({ connections: 1 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  const releaseId = await addTestRelease(t.store, 'finance')
  runId = await addTestRun(t.store, 'finance', { releaseId })
  // most runs are short, and one plan for all of them expects a short one
  await addHistory(owner, { area: 'finance', release: releaseId, runs: 2_000 })
  const pages = JSON.stringify([{ page: 'file/1', version: '1.0', holdsFor: {} }])
  await owner.begin(async (sql) => {
    // the rows are written as they stand at last, and triggers ask for the way to there
    await sql`set local session_replication_role = replica`
    await sql`create temporary table looks on commit drop as select n, 'look/' || n as key, 'read-' || n as receipt, now() - (${STEPS} - n) * interval '1 millisecond' as at, n <= ${STEPS} - 10 as is_over from generate_series(1, ${STEPS}) n`
    await sql`insert into run_steps (area_id, run_id, key, step, kind, state, started_at, ended_at) select 'finance', ${runId}, key, 'look', 'agent', case when is_over then 'failed' else 'running' end, at, case when is_over then at end from looks`
    await sql`insert into observations (area_id, id, run_id, tool_kind, tool, input, at, digest, kept_digest, kept_size, keep_until, documents)
      select 'finance', receipt, ${runId}, 'read', 'get-invoice', jsonb_build_object('invoiceId', n), at, 'd', 'k', 1, now(), ${pages}::text::jsonb from looks`
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, previous_digest, digest)
      select 'finance', ${runId}, 3 * n + place, place || ':' || key, at, type, 1, 'workflow', 'r', '{}', repeat('0', 64), repeat('0', 64) from looks cross join (values (0, 'action.asked'), (1, 'action.done'), (2, 'step.finished')) as events (place, type)`
    await sql`update runs set state = 'running', event_count = ${3 * STEPS + 2}, event_digest = repeat('0', 64) where id = ${runId}`
    await sql`insert into action_attempts (area_id, id, run_id, request_key, action, key, input_digest, state, sends, claimed_at, sent_at, ended_at)
      select 'finance', 'attempt-' || n, ${runId}, key, 'book-refund', 'invoice ' || n, 'd', case when is_over then 'done' else 'sent' end, 1, at, at, case when is_over then at end from looks`
    await sql`insert into approvals (area_id, id, run_id, request_key, digest, request, role, state, used_by, created_at, ends_at, ended_at)
      select 'finance', 'approval-' || n, ${runId}, key, 'd', '{}', 'finance-lead', 'used', 'attempt-' || n, at, at, at from looks`
  })
  await owner`vacuum analyze`
}, 60_000)
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

/** The answer, after the same was asked often enough and read few rows each time. Nothing of what it changes stays. */
async function readsFew(work: (tx: store.AreaTx) => Promise<unknown>): Promise<unknown> {
  for (let time = 1; ; time++) {
    const { answer, reads } = await readsInside(MOST, t.store, 'finance', work, { undo: true })
    expect({ time, reads }).toEqual({ time, reads: {} })
    if (time === TIMES) return answer
  }
}

const event = { at, type: 'step.finished', v: 1, actor: { kind: 'workflow', id: 'refund' }, releaseDigest: 'r', details: { inline: {} }, digest: 'a'.repeat(64) } as const
const observation = { id: 'new', tool: { kind: 'read', id: 'get-invoice' }, input: {}, forPerson: null, at, version: null, digest: 'd', kept: { digest: 'd', size: 1, keyId: null, until: at } } as const
const attempt = { id: 'new', caseId: 'c', releaseDigest: 'r', requestKey: 'look/new', action: 'book-refund', key: 'new', keyFields: ['1'], input: { inline: {} }, inputDigest: 'd', keyIsSent: true, at }

test.each<[string, (tx: store.AreaTx) => Promise<unknown>, unknown]>([
  ['its beginning', (tx) => store.startStep(tx, { runId, key: 'look/new', step: 'look', kind: 'read', at }), true],
  ['that it waits', (tx) => store.moveStep(tx, { runId, key: OPEN, to: 'waiting' }), true],
  ['itself', (tx) => store.getStep(tx, runId, { key: STEP, attempt: 1 }).then((step) => step?.state), 'failed'],
  ['its end', (tx) => store.endStep(tx, { runId, key: OPEN, state: 'done', at }), true],
  ['the state of the run after it', (tx) => store.settleRunState(tx, runId), undefined],
  ['the steps that are open', (tx) => store.listOpenSteps(tx, runId).then((all) => all.length), 10],
  ['the open step around a call', (tx) => store.openStepAround(tx, runId, `${OPEN}/clerk/1`), OPEN],
  ['what a call of a model cost', (tx) => store.addCost(tx, { runId, step: `${OPEN}/clerk/1`, usd: '0.01' }).then(() => store.getStep(tx, runId, { key: OPEN, attempt: 1 })).then((step) => step?.costUsd), '0.01'],
  ['to begin again', (tx) => store.startStepsAgain(tx, { runId, keys: [STEP, 'gone'], attempt: 2, at }), [{ key: STEP, kind: 'agent' }]],
  ['its event', (tx) => store.appendRunEvent(tx, runId, 'new', () => event).then((added) => added?.event.number), 3 * STEPS + 3],
  ['an event of before', (tx) => store.getRunEvent(tx, runId, `2:${STEP}`).then((found) => found?.number), 15_002],
  ['a read', (tx) => store.addObservation(tx, { ...observation, runId }), undefined],
  ['what it read', (tx) => store.getObservations(tx, runId, ['read-5000', 'read-1']).then((all) => all.map(({ id }) => id).toSorted()), ['read-1', 'read-5000']],
  ['in which runs it was read', (tx) => store.runsThatRead(tx, runId, ['read-5000', 'read-1']).then((all) => all.length), 1],
  ['that it was decided by what it read', (tx) => store.markDecided(tx, runId, ['read-5000', 'gone'], STEP).then(() => store.getObservations(tx, runId, ['read-5000'])).then(([one]) => one?.decidedIn), STEP],
  ['what an agent hands on', (tx) => store.markDecided(tx, runId, ['read-5000'], STEP).then(() => store.passOn(tx, runId, ['read-5000'], '~write')), ['read-5000~write']],
  ['its action', (tx) => store.findAttemptOfRequest(tx, { runId, requestKey: STEP, action: 'book-refund' }).then((found) => found?.id), 'attempt-5000'],
  ['a new action', (tx) => store.addAttempt(tx, { ...attempt, runId }).then((added) => added?.state), 'claimed'],
  ['that its action was sent and is done', (tx) => store.endAttempt(tx, { id: `attempt-${STEPS}`, runId }, { state: 'done', at, settledBy: 'answer', lookAt: null, output: { inline: {} } }).then((ended) => ended?.state), 'done'],
  ['its approval', (tx) => store.listApprovalsOfRequest(tx, { runId, requestKey: STEP }).then((all) => all.length), 1],
  ['whether an outside agent has asked this before', (tx) => store.doorRequest(tx, runId, ['new', STEP]), STEP],
  ['whether it has asked something else before', (tx) => store.doorRequest(tx, runId, ['new', 'newer']), null],
  ['what an outside agent has seen last', (tx) => store.listSeenByRun(tx, runId, 10), Array.from({ length: 10 }, (_, i) => `read-${STEPS - i}`)],
])('for a step of a long run: %s', async (_, work, answer) => {
  expect(await readsFew(work)).toEqual(answer)
})

test('an outside agent that has asked the same again and again: its last answers to different questions', async () => {
  await owner`update observations set input = '{}' where id <> all('{read-7,read-9}')`
  expect(await t.store.inArea('finance', (tx) => store.listSeenByRun(tx, runId, 10))).toEqual([`read-${STEPS}`, 'read-9', 'read-7'])
})
