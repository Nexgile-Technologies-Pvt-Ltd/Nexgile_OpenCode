/** CWK-6: the rows of `work_item_label_starts`, in a transaction of the organisation (service.ts says what they are for). */
import type { OrgTx } from '@nexgile/db'
import type { AutomationTrigger, LabelStart, LabelStartMissing, LabelStartRefusal, LabelStartState, LabelStartWait, TrackerConnectionKind } from '@nexgile/platform-client'
import { AUTOMATION_TRIGGERS_SQL, uuidArray } from '../store.ts'

/** Why it waits or was refused, with what belongs to it: a limit's numbers, or what the item lacks. Never a title or text. */
export interface StartDetails {
  used?: number
  max?: number
  missing?: Array<{ what: LabelStartMissing; names: string[] }>
}

export interface LabelStartRow {
  id: string
  orgId: string
  projectId: string
  automationId: string
  itemId: string
  activityId: string
  label: string
  askedBy: string | null
  askedIn: TrackerConnectionKind | null
  state: LabelStartState
  reason: LabelStartWait | LabelStartRefusal | null
  details: StartDetails
  roomAt: Date | null
  runId: string | null
  askedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  s.id, s.org_id as "orgId", s.project_id as "projectId", s.automation_id as "automationId", s.item_id as "itemId", s.activity_id::text as "activityId", s.label,
  s.asked_by as "askedBy", s.asked_in as "askedIn", s.state, s.reason, s.details, s.room_at as "roomAt", s.run_id as "runId", s.asked_at as "askedAt"`

/** A new line; null when this event has one already, or (`waiting`) another label starts the item. */
export async function insertStart(
  tx: OrgTx,
  start: Pick<LabelStartRow, 'projectId' | 'automationId' | 'itemId' | 'activityId' | 'label' | 'askedBy' | 'askedIn' | 'askedAt'>,
  state: 'waiting' | 'refused' = 'waiting',
): Promise<LabelStartRow | null> {
  const rows = await tx.named('label_starts.insert')<LabelStartRow>`
    insert into work_item_label_starts as s (id, org_id, project_id, automation_id, item_id, activity_id, label, asked_by, asked_in, state, asked_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${start.projectId}, ${start.automationId}, ${start.itemId}, ${start.activityId}::bigint, ${start.label},
      (select id from users where id = ${start.askedBy}::uuid), ${start.askedIn}, ${state}, ${start.askedAt}, ${start.askedAt})
    on conflict do nothing
    returning ${COLUMNS(tx)}`
  return rows[0] ?? null
}

export interface StartChange {
  state?: LabelStartState
  reason?: LabelStartRow['reason']
  details?: StartDetails
  roomAt?: Date | null
  runId?: string | null
}

export async function saveStart(tx: OrgTx, row: LabelStartRow, change: StartChange, at: Date): Promise<LabelStartRow> {
  const next = { state: row.state, reason: row.reason, details: row.details, roomAt: row.roomAt, runId: row.runId, ...change }
  const rows = await tx.named('label_starts.save')<LabelStartRow>`
    update work_item_label_starts s set state = ${next.state}, reason = ${next.reason}, details = ${JSON.stringify(next.details)}::text::jsonb, room_at = ${next.roomAt},
      run_id = ${next.runId}::uuid, updated_at = ${at}
    where s.org_id = ${tx.orgId} and s.id = ${row.id}
    returning ${COLUMNS(tx)}`
  if (!rows[0]) throw new Error('label starts: the line is gone')
  return rows[0]
}

/** The lines of an automation that wait, the first that was asked for first, locked. */
export async function waitingStarts(tx: OrgTx, automationId: string, limit: number): Promise<LabelStartRow[]> {
  return tx.named('label_starts.waiting')<LabelStartRow>`
    select ${COLUMNS(tx)} from work_item_label_starts s
    where s.org_id = ${tx.orgId} and s.automation_id = ${automationId} and s.state = 'waiting'
    order by s.asked_at, s.id limit ${limit} for update`
}

/** Why every waiting line of an automation waits, the same for all: the limit is the automation's. */
export async function saveWait(tx: OrgTx, automationId: string, wait: { reason: LabelStartWait; details: StartDetails; roomAt: Date | null }, at: Date): Promise<number> {
  const rows = await tx.named('label_starts.wait')`
    update work_item_label_starts set reason = ${wait.reason}, details = ${JSON.stringify(wait.details)}::text::jsonb, room_at = ${wait.roomAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and automation_id = ${automationId} and state = 'waiting'
    returning 1`
  return rows.length
}

/** Items of the automation that are being built. */
export async function runningStarts(tx: OrgTx, automationId: string): Promise<number> {
  const [row] = await tx.named('label_starts.running')<{ n: number }>`
    select count(*)::int as n from work_item_label_starts where org_id = ${tx.orgId} and automation_id = ${automationId} and state = 'running'`
  return row?.n ?? 0
}

/** The line whose run this is, locked; null: no label started it. */
export async function startOfRun(tx: OrgTx, runId: string): Promise<LabelStartRow | null> {
  const rows = await tx.named('label_starts.of_run')<LabelStartRow>`
    select ${COLUMNS(tx)} from work_item_label_starts s where s.org_id = ${tx.orgId} and s.run_id = ${runId} and s.state = 'running' for update`
  return rows[0] ?? null
}

/** The line that waits on an item or whose run goes on, locked. */
export async function activeStart(tx: OrgTx, itemId: string): Promise<LabelStartRow | null> {
  const rows = await tx.named('label_starts.active')<LabelStartRow>`
    select ${COLUMNS(tx)} from work_item_label_starts s where s.org_id = ${tx.orgId} and s.item_id = ${itemId} and s.state in ('waiting', 'running') for update`
  return rows[0] ?? null
}

/** The automations of a project that have items waiting. */
export async function automationsWithLines(tx: OrgTx, automationIds?: readonly string[]): Promise<string[]> {
  const rows = await tx.named('label_starts.automations')<{ id: string }>`
    select distinct automation_id as id from work_item_label_starts
    where org_id = ${tx.orgId} and state = 'waiting' ${automationIds ? tx.fragment`and automation_id = any(${uuidArray([...automationIds])}::uuid[])` : tx.fragment``}`
  return rows.map((r) => r.id)
}

/** The names of labels, as they are written (one that was deleted since is left out). */
export async function labelNames(tx: OrgTx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('label_starts.label_names')<{ name: string }>`
    select name from work_item_labels where org_id = ${tx.orgId} and id = any(${uuidArray([...ids])}::uuid[]) order by lower(name)`
  return rows.map((r) => r.name)
}

/** What the item's page shows: the line that waits or runs, else the newest of the item, with what its reader has to know of the automation, the asker and the line. */
export async function newestStart(tx: OrgTx, itemId: string): Promise<(Omit<LabelStart, 'mayStart'> & { triggers: AutomationTrigger[] }) | null> {
  const rows = await tx.named('label_starts.newest')<
    LabelStartRow & { automationName: string; askedByName: string | null; before: number; cloudRunId: string | null; triggers: AutomationTrigger[] }
  >`
    select ${COLUMNS(tx)}, a.name as "automationName", ${AUTOMATION_TRIGGERS_SQL(tx)} as triggers,
      (select u.display_name from users u where u.id = s.asked_by and u.deleted_at is null) as "askedByName",
      case when s.state = 'waiting' then (select count(*)::int from work_item_label_starts o
        where o.org_id = s.org_id and o.automation_id = s.automation_id and o.state = 'waiting' and (o.asked_at, o.id) < (s.asked_at, s.id)) else 0 end as before,
      (select c.id from work_item_runs c where c.org_id = s.org_id and c.automation_run_id = s.run_id order by c.created_at desc, c.id desc limit 1) as "cloudRunId"
    from work_item_label_starts s join automations a on a.org_id = s.org_id and a.id = s.automation_id
    where s.org_id = ${tx.orgId} and s.item_id = ${itemId}
    order by s.state in ('waiting', 'running') desc, s.asked_at desc, s.id desc limit 1`
  const row = rows[0]
  if (!row) return null
  const { used, max, missing } = row.details
  return {
    id: row.id,
    state: row.state,
    label: row.label,
    automationId: row.automationId,
    automationName: row.automationName,
    askedBy: row.askedBy ? { id: row.askedBy, name: row.askedByName } : null,
    askedIn: row.askedIn,
    askedAt: new Date(row.askedAt).toISOString(),
    waitsFor: row.state === 'waiting' ? (row.reason as LabelStartWait | null) : null,
    limit: row.state === 'waiting' && used !== undefined && max !== undefined ? { used, max } : null,
    roomAt: row.state === 'waiting' && row.roomAt ? new Date(row.roomAt).toISOString() : null,
    before: row.before,
    refusal: row.state === 'refused' ? (row.reason as LabelStartRefusal) : null,
    missing: missing ?? [],
    runId: row.cloudRunId,
    triggers: row.triggers,
  }
}

/** Lines that are over since `cutoff`, of every organisation: the daily sweep's (ids only). */
export async function sweepStarts(tx: OrgTx, ids: readonly string[], cutoff: Date): Promise<number> {
  const rows = await tx.named('label_starts.sweep')`
    delete from work_item_label_starts where org_id = ${tx.orgId} and id = any(${uuidArray([...ids])}::uuid[]) and asked_at < ${cutoff} and state not in ('waiting', 'running') returning 1`
  return rows.length
}
