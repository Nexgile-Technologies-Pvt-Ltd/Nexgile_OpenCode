/**
 * Tests out of real cases, until they are in Studio (QUA-3, #2043). What stands in one is encrypted with the key of its case before it comes here.
 * Each change names the revision that its person has seen, and answers false when that is not the newest one.
 */
import { lookedForIn } from '@nexgile/agent-spec/signs'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

/** `asked`: somebody else has to agree. `agreed`: it goes to Studio. `sent`: it is there. */
export const CASE_TEST_STATES = ['draft', 'asked', 'agreed', 'sent'] as const
export type CaseTestState = (typeof CASE_TEST_STATES)[number]

export interface CaseTestRow {
  id: string
  runId: string
  package: string
  /** Of the release with which the run worked. */
  version: string
  releaseDigest: string
  state: CaseTestState
  revision: number
  madeBy: string
  madeAt: Date
  changedAt: Date
  askedBy: string | null
  askedAt: Date | null
  /** After the second look it came back. */
  returnedBy: string | null
  returnedAt: Date | null
  agreedBy: string | null
  agreedAt: Date | null
  /** Since then it can be in Studio. */
  triedAt: Date | null
  /** Why Studio did not take it the last time. */
  problem: string | null
  sentAt: Date | null
  /** The set to which it belongs. Then it is changed, agreed to and given out with all others of it (`case-sets.ts`). Null: somebody made it alone. */
  setId: string | null
}
/** `body` null: the data of its case is deleted. */
export type CaseTestWithBody = CaseTestRow & { body: Uint8Array | null }

const columns = (tx: AreaTx) => partOf(tx)`
  t.id::text as id, t.run_id as "runId", t.package, t.version, t.release_digest as "releaseDigest", t.state, t.revision, t.made_by as "madeBy", t.made_at as "madeAt", t.changed_at as "changedAt", t.asked_by as "askedBy", t.asked_at as "askedAt",
  t.returned_by as "returnedBy", t.returned_at as "returnedAt", t.agreed_by as "agreedBy", t.agreed_at as "agreedAt", t.tried_at as "triedAt", t.problem, t.sent_at as "sentAt", t.set_id::text as "setId"`

/**
 * Keeps a new draft. A run has one test that is not in Studio yet: when there is one already, its number comes back, whoever made it. Null: the
 * run is not there any more, or its data is deleted.
 */
export async function addCaseTest(tx: AreaTx, { id, runId, body, by, at }: { id: string; runId: string; body: Uint8Array; by: string; at: Date }): Promise<string | null> {
  const sql = sqlOf(tx)
  // whoever deletes the data of the case holds its runs
  const run = one(
    await sql<{ package: string; version: string; digest: string; is: boolean }>`
      select r.package, l.version, l.digest, r.record_deleted_by is null and r.values_deleted_at is null and c.data_key_destroyed_at is null as is
      from runs r join releases l on l.area_id = r.area_id and l.id = r.release_id join cases c on c.area_id = r.area_id and c.id = r.case_id
      where r.area_id = ${tx.area} and r.id = ${runId} for no key update of r`,
  )
  if (!run?.is) return null
  const added = await sql`
    insert into case_tests (area_id, id, run_id, package, version, release_digest, body, made_by, made_at, changed_at)
    values (${tx.area}, ${id}::uuid, ${runId}, ${run.package}, ${run.version}, ${run.digest}, ${body}, ${by}, ${at}, ${at}) on conflict (area_id, run_id) where state <> 'sent' do nothing returning 1`
  return added.length > 0 ? id : one(await sql<{ id: string }>`select id::text as id from case_tests where area_id = ${tx.area} and run_id = ${runId} and state <> 'sent'`)!.id
}

export async function getCaseTest(tx: AreaTx, id: string): Promise<CaseTestWithBody | null> {
  const row = one(await sqlOf(tx)<CaseTestWithBody>`select ${columns(tx)}, t.body from case_tests t where t.area_id = ${tx.area} and t.id = ${id}::uuid`)
  return row && { ...row, body: row.body && new Uint8Array(row.body) }
}

export interface CaseTestsAsked {
  states?: readonly CaseTestState[]
  runIds?: readonly string[]
  /** Not those that belong to a set. */
  isAlone?: boolean
  /** Part of the key of the case, or of what the run is about. */
  search?: string
  /** The last one of the page before. */
  before?: { madeAt: Date; id: string } | undefined
  limit?: number
}
/** The newest first, without what stands in them. */
export async function listCaseTests(tx: AreaTx, { states, runIds, isAlone, search, before, limit }: CaseTestsAsked = {}): Promise<CaseTestRow[]> {
  const part = partOf(tx)
  return all(
    await sqlOf(tx)<CaseTestRow>`
      select ${columns(tx)} from case_tests t where t.area_id = ${tx.area}
        ${states ? part`and t.state = any(array(select jsonb_array_elements_text(${JSON.stringify(states)}::text::jsonb)))` : part``}
        ${runIds ? part`and t.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))` : part``}
        ${isAlone ? part`and t.set_id is null` : part``}
        ${search ? part`and (select c.key ~ ${lookedForIn(search)} or r.subject ~ ${lookedForIn(search)} from runs r join cases c on c.area_id = r.area_id and c.id = r.case_id where r.area_id = ${tx.area} and r.id = t.run_id)` : part``}
        ${before ? part`and (t.made_at, t.id) < (${before.madeAt}::timestamptz, ${before.id}::uuid)` : part``}
      order by t.made_at desc, t.id desc limit ${pageSize(limit)}`,
  )
}

/** Those that somebody made alone. */
export async function countCaseTests(tx: AreaTx): Promise<Record<CaseTestState, number>> {
  const rows = await sqlOf(tx)<{ state: CaseTestState; count: number }>`select state, count(*)::int as count from case_tests where area_id = ${tx.area} and set_id is null group by state`
  return { draft: 0, asked: 0, agreed: 0, sent: 0, ...Object.fromEntries(rows.map(({ state, count }) => [state, count])) }
}

export interface SeenCaseTest {
  id: string
  revision: number
}
/** A draft gets another content. This and the next ones never touch a test that belongs to a set. */
export async function changeCaseTest(tx: AreaTx, { id, revision }: SeenCaseTest, { body, at }: { body: Uint8Array; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update case_tests set body = ${body}, revision = revision + 1, changed_at = ${at} where area_id = ${tx.area} and id = ${id}::uuid and set_id is null and state = 'draft' and revision = ${revision} returning 1`
  return rows.length > 0
}
/** Whoever made it is ready, and somebody else has to look. */
export async function askForCaseTest(tx: AreaTx, { id, revision }: SeenCaseTest, { body, by, at }: { body: Uint8Array; by: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update case_tests set state = 'asked', body = ${body}, asked_by = ${by}, asked_at = ${at}, revision = revision + 1, changed_at = ${at}
    where area_id = ${tx.area} and id = ${id}::uuid and set_id is null and state = 'draft' and revision = ${revision} returning 1`
  return rows.length > 0
}
/** Somebody looked and does not agree yet. */
export async function returnCaseTest(tx: AreaTx, { id, revision }: SeenCaseTest, { body, by, at }: { body: Uint8Array; by: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update case_tests set state = 'draft', body = ${body}, asked_by = null, asked_at = null, returned_by = ${by}, returned_at = ${at}, revision = revision + 1, changed_at = ${at}
    where area_id = ${tx.area} and id = ${id}::uuid and set_id is null and state = 'asked' and revision = ${revision} returning 1`
  return rows.length > 0
}
/** The second yes. Nobody gives it to their own. */
export async function agreeToCaseTest(tx: AreaTx, { id, revision }: SeenCaseTest, { by, at }: { by: string; at: Date }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update case_tests set state = 'agreed', agreed_by = ${by}, agreed_at = ${at}, next_at = ${at}, revision = revision + 1, changed_at = ${at}
    where area_id = ${tx.area} and id = ${id}::uuid and set_id is null and state = 'asked' and revision = ${revision} and asked_by <> ${by} returning 1`
  return rows.length > 0
}
/** Deletes one that is not in Studio, as far as anybody knows. */
export async function dropCaseTest(tx: AreaTx, { id, revision }: SeenCaseTest): Promise<boolean> {
  const rows = await sqlOf(tx)`delete from case_tests where area_id = ${tx.area} and id = ${id}::uuid and set_id is null and state <> 'sent' and revision = ${revision} returning 1`
  return rows.length > 0
}

/** It is about to leave. False: nobody wants it to any more. */
export async function noteCaseTestLeaves(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`update case_tests set tried_at = coalesce(tried_at, ${at}::timestamptz) where area_id = ${tx.area} and id = ${id}::uuid and state = 'agreed' returning 1`
  return rows.length > 0
}
/** Studio did not take it. `isAway`: nobody knows whether it did. True: it did not wait for this reason before. */
export async function noteCaseTestWaits(tx: AreaTx, id: string, { problem, nextAt, isAway }: { problem: string; nextAt: Date; isAway: boolean }): Promise<boolean> {
  const rows = await sqlOf(tx)<{ isNew: boolean }>`
    update case_tests t set problem = ${problem}, next_at = ${nextAt}, tried_at = case when ${isAway}::boolean then t.tried_at end
    from case_tests before where before.area_id = t.area_id and before.id = t.id and t.area_id = ${tx.area} and t.id = ${id}::uuid and t.state = 'agreed' returning before.problem is distinct from t.problem as "isNew"`
  return rows[0]?.isNew ?? false
}
export async function noteCaseTestSent(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`update case_tests set state = 'sent', sent_at = ${at}, problem = null, next_at = null where area_id = ${tx.area} and id = ${id}::uuid and state = 'agreed' returning 1`
  return rows.length > 0
}

/** The tests of these runs go with the data of their case. Of one that is in Studio stays that it was given out, by whom and when. */
export async function forgetCaseTests(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from case_tests where area_id = ${tx.area} and state <> 'sent' and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
  await sql`update case_tests set body = null where area_id = ${tx.area} and body is not null and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}

/** With the record of their runs goes that they were given out, too. */
export async function deleteCaseTests(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from case_tests where area_id = ${tx.area} and run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb)))`
}
