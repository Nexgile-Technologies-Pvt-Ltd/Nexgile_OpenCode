/** What a restore from a backup means for an area (SHP-2): until an operator has opened it again, no action leaves. */
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

/**
 * How the Runtime came to know it. `older`: the mark in the object store is ahead of this database. `other`: the mark is of another life of
 * the installation. `missing`: there was a mark, and it is gone. `by_hand`: somebody said so on the server.
 */
export type RecoveryReason = 'older' | 'other' | 'missing' | 'by_hand'

export interface RecoveryRow {
  id: string
  why: RecoveryReason
  beganAt: Date
  /** The time of the backup, as far as it is known. */
  backTo: Date | null
  openedAt: Date | null
  openedBy: string | null
  reason: string | null
  /** Until then, an action is looked for before it is done. */
  lookUntil: Date | null
}

/** The restore that still matters for what the area does now, or null. */
export async function getRecovery(tx: AreaTx): Promise<{ id: string; isOpened: boolean } | null> {
  return one(
    await sqlOf(tx)<{ id: string; isOpened: boolean }>`
      select id, opened_at is not null as "isOpened" from recoveries
      where area_id = ${tx.area} and (opened_at is null or look_until > now()) order by opened_at is not null, began_at desc limit 1`,
  )
}

/**
 * The last restore after which this run may repeat what was done already, or null. A run that was started once the area was open again knows of
 * everything. `isOlder`: the run was in the backup, and what works outside of the database for it went on without it.
 */
export async function getRecoveryOfRun(tx: AreaTx, runId: string): Promise<{ id: string; isOlder: boolean } | null> {
  return one(
    await sqlOf(tx)<{ id: string; isOlder: boolean }>`
      select x.id, r.created_at < x.began_at as "isOlder" from runs r join recoveries x on x.area_id = r.area_id and (x.opened_at is null or x.opened_at > r.created_at)
      where r.area_id = ${tx.area} and r.id = ${runId} order by x.began_at desc, x.id limit 1`,
  )
}

/**
 * Whether nothing may be deleted in this area only because its time is over: it waits after a restore. A hold for a legal case, or a longer time,
 * that somebody has set since the backup is gone with it, and has to be set again first. What people delete themselves goes as always. In a closed
 * area nobody could set or open anything, so there the time goes on.
 */
export async function keepsAllAfterRestore(tx: AreaTx): Promise<boolean> {
  return one(await sqlOf(tx)<{ keeps: boolean }>`
    select exists (select 1 from recoveries r join areas a on a.id = r.area_id where r.area_id = ${tx.area} and r.opened_at is null and a.closed_at is null) as keeps`)!.keeps
}

/** The newest first. */
export async function listRecoveries(tx: AreaTx, limit?: number): Promise<RecoveryRow[]> {
  return all(
    await sqlOf(tx)<RecoveryRow>`
      select id, why, began_at as "beganAt", back_to as "backTo", opened_at as "openedAt", opened_by as "openedBy", reason, look_until as "lookUntil"
      from recoveries where area_id = ${tx.area} order by opened_at is not null, began_at desc, id limit ${pageSize(limit)}`,
  )
}

/** Null: it is told already, or there is no recovery that is open. `lists`: the numbers of the signed lists that the database has lost. */
export async function markRecoveryTold(tx: AreaTx, { at, lists }: { at: Date; lists: LostLists | null }): Promise<Pick<RecoveryRow, 'why' | 'backTo'> | null> {
  return one(
    await sqlOf(tx)<Pick<RecoveryRow, 'why' | 'backTo'>>`
      update recoveries set told_at = ${at}, lists_from = ${lists?.from ?? null}, lists_to = ${lists?.to ?? null}
      where area_id = ${tx.area} and opened_at is null and told_at is null returning why, back_to as "backTo"`,
  )
}

export interface LostLists {
  from: number
  to: number
}

/** The signed lists that restores have lost, the first numbers first. `isKnown` false: there was a restore, and nobody has looked for them yet. */
export async function listLostLists(tx: AreaTx): Promise<{ isKnown: boolean; lost: Array<LostLists & { at: Date }> }> {
  const rows = await sqlOf(tx)<{ from: number | null; to: number | null; at: Date; told: boolean }>`
    select lists_from as "from", lists_to as "to", began_at as at, told_at is not null as told from recoveries where area_id = ${tx.area} order by lists_from`
  return { isKnown: rows.every(({ told }) => told), lost: rows.flatMap(({ from, to, at }) => (from === null || to === null ? [] : [{ from, to, at }])) }
}

/** Actions may leave again. False: somebody was faster, or there is no such recovery. */
export async function openAfterRestore(tx: AreaTx, id: string, set: { by: string; reason: string; at: Date; lookUntil: Date }): Promise<boolean> {
  return (
    (await sqlOf(tx)`
      update recoveries set opened_at = ${set.at}, opened_by = ${set.by}, reason = ${set.reason}, look_until = ${set.lookUntil}
      where area_id = ${tx.area} and id = ${id} and opened_at is null returning id`).length > 0
  )
}

/** What the look at the business system showed when the run was held: that the action is not there, or nothing that can be used. */
export type LookedFor = 'not_there' | 'unclear'

export interface RecoveryQuestion {
  questionId: string
  recoveryId: string
  saw: LookedFor
  action: string
}

export async function addRecoveryQuestion(tx: AreaTx, question: RecoveryQuestion): Promise<void> {
  await sqlOf(tx)`
    insert into recovery_questions (area_id, question_id, recovery_id, saw, action)
    values (${tx.area}, ${question.questionId}, ${question.recoveryId}, ${question.saw}, ${question.action}) on conflict do nothing`
}

export interface WaitingAction extends RecoveryQuestion {
  runId: string
  title: string
  askedAt: Date
}

/**
 * The actions that wait for an operator now, the oldest first. `isOver`: only those whose question holds nobody any more. The area was opened
 * and the action was not there, or there was another restore since, which asks anew.
 */
export async function listWaitingActions(tx: AreaTx, { isOver = false }: { isOver?: boolean } = {}, limit?: number): Promise<WaitingAction[]> {
  return all(
    await sqlOf(tx)<WaitingAction>`
      select r.question_id as "questionId", r.recovery_id as "recoveryId", r.saw, r.action, q.run_id as "runId", q.title, q.created_at as "askedAt"
      from recovery_questions r join questions q on q.area_id = r.area_id and q.id = r.question_id join recoveries x on x.area_id = r.area_id and x.id = r.recovery_id
      where r.area_id = ${tx.area} and q.state = 'open' and (not ${isOver} or (x.opened_at is not null
        and (r.saw = 'not_there' or exists (select 1 from recoveries n where n.area_id = x.area_id and n.began_at > x.began_at))))
      order by q.created_at, q.id limit ${pageSize(limit)}`,
  )
}

export async function countWaitingActions(tx: AreaTx): Promise<Record<LookedFor, number>> {
  const rows = await sqlOf(tx)<{ saw: LookedFor; n: number }>`
    select r.saw, count(*)::int as n from recovery_questions r join questions q on q.area_id = r.area_id and q.id = r.question_id
    where r.area_id = ${tx.area} and q.state = 'open' group by r.saw`
  return { not_there: 0, unclear: 0, ...Object.fromEntries(rows.map(({ saw, n }) => [saw, n])) }
}

// ---- a look at a restored database, before anything works on it

export interface OpenWork {
  /** Runs that are not over, and those of them that wait for a person, an event or a time. */
  runs: number
  waiting: number
  /** Actions that were on their way, and those of which nobody could tell whether they happened. */
  onTheirWay: number
  unknown: number
}

export async function countOpenWork(tx: AreaTx): Promise<OpenWork> {
  const [work] = await sqlOf(tx)<OpenWork>`
    select r.runs, r.waiting, a."onTheirWay", a.unknown from
      (select count(*)::int as runs, count(*) filter (where state = 'waiting')::int as waiting from runs where area_id = ${tx.area} and ended_at is null) r,
      (select count(*) filter (where state <> 'unknown')::int as "onTheirWay", count(*) filter (where state = 'unknown')::int as unknown
       from action_attempts where area_id = ${tx.area} and state in ('claimed', 'sent', 'unknown')) a`
  return work!
}

/** The open runs that the engine has, in the order of their ids. */
export async function listRunsOfEngine(tx: AreaTx, { after, limit }: { after: string; limit: number }): Promise<string[]> {
  const rows = await sqlOf(tx)<{ id: string }>`
    select r.id from runs r where r.area_id = ${tx.area} and r.ended_at is null and r.id > ${after}
      and not exists (select 1 from starts s where s.area_id = r.area_id and s.run_id = r.id and s.given_at is null)
    order by r.id limit ${pageSize(limit, 1000)}`
  return all(rows).map(({ id }) => id)
}

export interface NamedObject {
  /** The name in the object store. */
  object: string
  digest: string
  /** Null: the row does not say it. */
  size: number | null
}

/** Where a walk over them stands: it goes on behind the file, the release or the run with this id. */
export interface ObjectsFrom {
  of: 'files' | 'releases' | 'runs'
  after: string
}
const WALK = ['files', 'releases', 'runs'] as const

/**
 * What the rows of the next `limit` files, releases or runs name in the object store, in the order of the names. `next` is null behind the last one.
 * What the events of the record name, its own check reads. Each page reads its own runs alone: a page out of all names would read every run each time.
 */
export async function listNamedObjects(tx: AreaTx, { of, after }: ObjectsFrom, limit: number): Promise<{ named: NamedObject[]; next: ObjectsFrom | null }> {
  const sql = sqlOf(tx)
  const part = partOf(tx)
  const ids = all(await sql<{ id: string }>`select id from ${of === 'files' ? part`files` : of === 'releases' ? part`releases` : part`runs`} where area_id = ${tx.area} and id > ${after} order by id limit ${pageSize(limit, 1000)}`)
  const last = ids.length < limit ? null : ids.at(-1)!.id
  // a row whose run is gone stands behind the last run, so the last page has no end
  const here = (id: ReturnType<typeof part>) => part`${id} > ${after} ${last === null ? part`` : part`and ${id} <= ${last}`}`
  const ofRun = here(part`run_id`)
  const rows = await sql<{ object: string; digest: string; size: string | null }>`
    select distinct object collate "C" as object, digest, size::text as size from (${
      of === 'files' ? part`
      select ${tx.area} || '/files/' || f.id || '/' || (p.part ->> 0) as object, p.part ->> 0 as digest, null::bigint as size from files f cross join lateral jsonb_array_elements(f.parts || coalesce(f.unlocked -> 'parts', '[]'::jsonb)) p (part) where f.area_id = ${tx.area} and f.state <> 'gone' and ${here(part`f.id`)}`
      : of === 'releases' ? part`
      select ${tx.area} || '/releases/' || id || '/' || archive_digest as object, archive_digest as digest, archive_size as size from releases where area_id = ${tx.area} and not is_call and ${here(part`id`)}`
      : part`
      select ${tx.area} || '/runs/' || id || '/' || input_digest as object, input_digest as digest, input_size as size from runs where area_id = ${tx.area} and input is null and input_digest is not null and ${here(part`id`)}
      union all select ${tx.area} || '/runs/' || id || '/' || output_digest, output_digest, output_size from runs where area_id = ${tx.area} and output is null and output_digest is not null and ${here(part`id`)}
      union all select ${tx.area} || '/runs/' || run_id || '/' || input_digest, input_digest, input_size from run_steps where area_id = ${tx.area} and input is null and input_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || output_digest, output_digest, output_size from run_steps where area_id = ${tx.area} and output is null and output_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || input_digest, input_digest, input_size from action_attempts where area_id = ${tx.area} and input is null and input_size is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || output_digest, output_digest, output_size from action_attempts where area_id = ${tx.area} and output is null and output_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || request_digest, request_digest, request_size from approvals where area_id = ${tx.area} and request is null and request_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || request_digest, request_digest, request_size from questions where area_id = ${tx.area} and request is null and request_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || run_id || '/' || answer_digest, answer_digest, answer_size from questions where area_id = ${tx.area} and answer is null and answer_digest is not null and ${ofRun}
      union all select ${tx.area} || '/runs/' || q.run_id || '/' || o.answer_digest, o.answer_digest, o.answer_size from outside_people o join questions q on q.area_id = o.area_id and q.id = o.question_id where o.area_id = ${tx.area} and o.answer is null and o.answer_digest is not null and ${here(part`q.run_id`)}
      union all select ${tx.area} || '/runs/' || a.run_id || '/' || o.answer_digest, o.answer_digest, o.answer_size from outside_people o join approvals a on a.area_id = o.area_id and a.id = o.approval_id where o.area_id = ${tx.area} and o.answer is null and o.answer_digest is not null and ${here(part`a.run_id`)}
      union all select ${tx.area} || '/runs/' || q.run_id || '/' || f.digest, f.digest, f.size from question_files f join questions q on q.area_id = f.area_id and q.id = f.question_id where f.area_id = ${tx.area} and f.state <> 'gone' and ${here(part`q.run_id`)}
      union all select ${tx.area} || '/runs/' || run_id || '/observations/' || id || '/' || kept_digest, kept_digest, kept_size from observations where area_id = ${tx.area} and kept_digest is not null and deleted_at is null and ${ofRun}
      -- a long one lies there, and its row has the name: record/private-part.ts says how
      union all select ${tx.area} || '/runs/' || run_id || '/private-' || encode(substring(body from 2 for 32), 'hex'), encode(substring(body from 2 for 32), 'hex'), ('x' || encode(substring(body from 34 for 8), 'hex'))::bit(64)::bigint
        from conversation_sheets where area_id = ${tx.area} and length(body) = 41 and get_byte(body, 0) = 1 and ${ofRun}`}
    ) named order by 1`
  return {
    named: rows.map(({ size, ...row }) => ({ ...row, size: size === null ? null : Number(size) })),
    next: last !== null ? { of, after: last } : of === 'runs' ? null : { of: WALK[WALK.indexOf(of) + 1]!, after: '' },
  }
}
