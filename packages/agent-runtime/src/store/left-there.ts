/**
 * What the last action has left at a record of a business system, for the question whether somebody has changed it since (docs/agents/changed-by-hand.md). Each line belongs to an
 * attempt and ends with it: what failed has left nothing there.
 */
import { type AreaTx, sqlOf } from './internal.ts'

export interface LeftRow {
  attemptId: string
  record: string
  value: string
  at: Date
}

/** A person has said that what stands there now is to stay. */
export interface KeptAsItIs {
  at: Date
  approvalId: string
  /** The digest of what stood there when they said so. */
  now: string
}

export interface LastLeft {
  attemptId: string
  runId: string
  state: string
  /** When it was known that it stands there. */
  at: Date
  /** The digest of what was left. */
  value: string
  /** The attempt with which somebody has taken it back since, as far as nobody knows that this has failed. */
  undoneBy: string | null
  /** The package itself has made up for it since, as with a step that cancels. */
  isMadeUp: boolean
  kept: KeptAsItIs | null
}

export async function addLeft(tx: AreaTx, { attemptId, record, value, at }: LeftRow): Promise<void> {
  await sqlOf(tx)`insert into left_there (area_id, attempt_id, record, value, at) values (${tx.area}, ${attemptId}, ${record}, ${value}, ${at})`
}

/** What was left last at this record, whichever run it was, also when nobody knows yet whether it has arrived. `record`: the digest of each key of the Runtime, because a line of before has that of an older one. */
export async function lastLeft(tx: AreaTx, { record, own }: { record: readonly string[]; own: { runId: string; requestKey: string } }): Promise<LastLeft | null> {
  const [row] = await sqlOf(tx)<Omit<LastLeft, 'kept'> & { keptAt: Date | null; keptApproval: string | null; keptNow: string | null }>`
    select l.attempt_id as "attemptId", a.run_id as "runId", a.state, coalesce(a.changed_at, a.claimed_at) as at, l.value, l.kept_at as "keptAt", l.kept_approval as "keptApproval", l.kept_now as "keptNow",
      (select u.id from action_attempts u where u.area_id = a.area_id and u.undoes = a.id and u.state <> 'failed' limit 1) as "undoneBy",
      exists (select 1 from action_attempts m where m.area_id = a.area_id and m.makes_up_for = a.id and m.state <> 'failed') as "isMadeUp"
    from left_there l join action_attempts a on a.area_id = l.area_id and a.id = l.attempt_id
    where l.area_id = ${tx.area} and l.record = any (array(select jsonb_array_elements_text(${JSON.stringify(record)}::text::jsonb)))
      and a.state <> 'failed' and not (a.run_id = ${own.runId} and a.request_key = ${own.requestKey})
    order by l.at desc, l.attempt_id desc limit 1`
  if (!row) return null
  const { keptAt, keptApproval, keptNow, ...left } = row
  return { ...left, kept: keptAt === null ? null : { at: keptAt, approvalId: keptApproval!, now: keptNow! } }
}

/** Somebody was asked whether what this attempt has left is to stand there again, and said no. */
export async function keepAsItIs(tx: AreaTx, attemptId: string, { at, approvalId, now }: KeptAsItIs): Promise<void> {
  await sqlOf(tx)`update left_there set kept_at = ${at}, kept_approval = ${approvalId}, kept_now = ${now} where area_id = ${tx.area} and attempt_id = ${attemptId}`
}

export async function deleteOldLeft(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from left_there where area_id = ${tx.area} and at < ${before} and (kept_at is null or kept_at < ${before})`
}
