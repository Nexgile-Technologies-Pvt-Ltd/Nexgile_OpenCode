/**
 * What the actions have left at a record of a business system, for the question whether somebody has changed it since (docs/agents/changed-by-hand.md). Each line belongs to an
 * attempt and ends with it: what failed has left nothing there.
 */
import { all, type AreaTx, sqlOf } from './internal.ts'

export interface LeftRow {
  attemptId: string
  record: string
  value: string
  at: Date
  /** The digest of what stands in each field then. */
  fields: Record<string, string | null>
  /** When a person has said yes to this one, whatever another one of ours does. */
  agreedAt: Date | null
}

/** A person has said that what stands there now is to stay. */
export interface KeptAsItIs {
  at: Date
  approvalId: string
  /** The digest of what stood there when they said so. */
  now: string
}

export interface LeftBefore extends Omit<LeftRow, 'record'> {
  runId: string
  state: string
  /** When it was known that it stands there. */
  at: Date
  /** The attempt with which somebody has taken it back since, as far as nobody knows that this has failed. */
  undoneBy: string | null
  /** The package itself has made up for it since, as with a step that cancels. */
  isMadeUp: boolean
  kept: KeptAsItIs | null
  by: { package: string; workflow: string; agent: string | null; release: string }
  /** By the same step or agent of the same workflow as the one that asks. */
  isOwn: boolean
}

/** So far somebody looks back: one value and another one in turns, for a week of nights. */
const MOST_LEFT = 30

export async function addLeft(tx: AreaTx, { attemptId, record, value, at, fields, agreedAt }: LeftRow): Promise<void> {
  await sqlOf(tx)`
    insert into left_there (area_id, attempt_id, record, value, at, fields, agreed_at)
    values (${tx.area}, ${attemptId}, ${record}, ${value}, ${at}, ${JSON.stringify(fields)}::text::jsonb, ${agreedAt})`
}

/**
 * What was left last in one of these fields of this record, the newest first, whichever run it was, also when nobody knows yet whether it has arrived. `record`: the digest of each key
 * of the Runtime, because a line of before has that of an older one.
 */
export async function listLeft(tx: AreaTx, { record, fields, own }: { record: readonly string[]; fields: readonly string[]; own: { runId: string; requestKey: string; agent: string | null } }): Promise<LeftBefore[]> {
  type Raw = Omit<LeftBefore, 'kept' | 'by' | 'fields'> & { fields: string; keptAt: Date | null; keptApproval: string | null; keptNow: string | null; package: string; workflow: string; agent: string | null; release: string }
  const rows = await sqlOf(tx)<Raw>`
    select l.attempt_id as "attemptId", a.run_id as "runId", a.state, coalesce(a.changed_at, a.claimed_at) as at, l.value, l.fields::text as fields, l.agreed_at as "agreedAt",
      l.kept_at as "keptAt", l.kept_approval as "keptApproval", l.kept_now as "keptNow", r.package, r.workflow, by_agent.id as agent, p.digest as release,
      r.package = o.package and r.workflow = o.workflow and by_agent.id is not distinct from ${own.agent}::text as "isOwn",
      (select u.id from action_attempts u where u.area_id = a.area_id and u.undoes = a.id and u.state <> 'failed' limit 1) as "undoneBy",
      exists (select 1 from action_attempts m where m.area_id = a.area_id and m.makes_up_for = a.id and m.state <> 'failed') as "isMadeUp"
    from left_there l join action_attempts a on a.area_id = l.area_id and a.id = l.attempt_id join runs r on r.area_id = a.area_id and r.id = a.run_id join releases p on p.area_id = r.area_id and p.id = r.release_id
      join runs o on o.area_id = l.area_id and o.id = ${own.runId}
      cross join lateral (select case when a.note #>> '{by,kind}' = 'agent' then a.note #>> '{by,id}' end as id) by_agent
    where l.area_id = ${tx.area} and l.record = any (array(select jsonb_array_elements_text(${JSON.stringify(record)}::text::jsonb)))
      and l.fields ?| array(select jsonb_array_elements_text(${JSON.stringify(fields)}::text::jsonb))
      and a.state <> 'failed' and not (a.run_id = ${own.runId} and a.request_key = ${own.requestKey})
    order by l.at desc, l.attempt_id desc limit ${MOST_LEFT}`
  return all(rows).map(({ keptAt, keptApproval, keptNow, package: name, workflow, agent, release, fields: kept, ...left }) => ({
    ...left, fields: JSON.parse(kept) as LeftRow['fields'], by: { package: name, workflow, agent, release }, kept: keptAt === null ? null : { at: keptAt, approvalId: keptApproval!, now: keptNow! },
  }))
}

/** Somebody was asked whether what this attempt has left is to stand there again, and said no. */
export async function keepAsItIs(tx: AreaTx, attemptId: string, { at, approvalId, now }: KeptAsItIs): Promise<void> {
  await sqlOf(tx)`update left_there set kept_at = ${at}, kept_approval = ${approvalId}, kept_now = ${now} where area_id = ${tx.area} and attempt_id = ${attemptId}`
}

export async function deleteOldLeft(tx: AreaTx, before: Date): Promise<void> {
  await sqlOf(tx)`delete from left_there where area_id = ${tx.area} and at < ${before} and (kept_at is null or kept_at < ${before})`
}
