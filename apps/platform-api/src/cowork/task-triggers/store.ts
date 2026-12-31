/**
 * AUT-2: the triggers of tasks as rows of `cowork_task_starts` (kind `trigger`): `event` is what one waits for, `source_id` the project of Specs, the
 * repository or the tracker where, and `settings.trigger` the whole of it. Every statement runs inside its organisation.
 */
import type { OrgTx } from '@nexgile/db'
import { sourceIdOf, TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TaskTrigger, type TaskTriggerType } from '@nexgile/platform-client'
import { textArray } from '../../specs/requirement-sources.ts'
import { uuidArray } from '../../specs/work-items/rules.ts'
import type { TaskKey } from '../task-starts/store.ts'

export const isTriggerType = (value: unknown): value is TaskTriggerType => (TASK_TRIGGER_TYPES as readonly unknown[]).includes(value)

/** A trigger that is on, of a task that is on, in a workspace that is there. */
export interface Listener extends TaskKey {
  id: string
  trigger: TaskTrigger
  /** Whose rights count. */
  madeBy: string
  /** Since then it listens, or its task is on again: what was there before is no news. */
  since: Date
}

/** Who listens to these sources for one of these events, the triggers of a task in the order in which they were added. */
export async function listenersOf(tx: OrgTx, sourceIds: readonly string[], types: readonly TaskTriggerType[]): Promise<Listener[]> {
  if (sourceIds.length === 0 || types.length === 0) return []
  const rows = await tx.named('cowork.task_triggers_listening')<Omit<Listener, 'trigger'> & { trigger: unknown }>`
    select s.id, s.workspace_id as "workspaceId", s.task_id as "taskId", s.settings->'trigger' as trigger, s.made_by as "madeBy", greatest(s.made_at, t.enabled_at) as since
    from cowork_task_starts s
      join cowork_tasks t on t.org_id = s.org_id and t.workspace_id = s.workspace_id and t.task_id = s.task_id and t.gone_at is null and t.enabled
      join workspaces w on w.id = s.workspace_id and w.org_id = s.org_id and w.state not in ('deleting', 'deleted') and w.desired_state <> 'deleted'
    where s.org_id = ${tx.orgId} and s.kind = 'trigger' and s.enabled and s.made_by is not null
      and s.source_id = any(${uuidArray(sourceIds)}::uuid[]) and s.event = any(${textArray(types)}::text[])
    order by s.workspace_id, s.task_id, s.created_at, s.id`
  // one that a later release wrote and this one does not know starts nothing here
  return rows.flatMap((row) => {
    const read = TaskTrigger.safeParse(row.trigger)
    return read.success ? [{ ...row, trigger: read.data, since: new Date(row.since) }] : []
  })
}

/** By the person whose rights count. */
export function byMaker(listeners: readonly Listener[]): Map<string, Listener[]> {
  const out = new Map<string, Listener[]>()
  for (const one of listeners) out.set(one.madeBy, [...(out.get(one.madeBy) ?? []), one])
  return out
}

/**
 * Whether anybody listens there at all: asked in the transaction of each event, so it reads one index and nothing else. A guest of a project sees no
 * task of the organisation: what they do is told, and the job finds out.
 */
export async function isHeard(tx: OrgTx, sourceId: string, types: readonly TaskTriggerType[]): Promise<boolean> {
  const [row] = await tx.named('cowork.task_triggers_heard')<{ any: boolean }>`
    select exists (select 1 from cowork_task_starts where org_id = ${tx.orgId} and source_id = ${sourceId} and event = any(${textArray(types)}::text[]) and kind = 'trigger' and enabled)
      or not (select public.guest_open()) as any`
  return row!.any
}

export interface TriggerRow extends TaskKey {
  id: string
  event: string
  /** As it was saved. */
  trigger: unknown
  enabled: boolean
  version: number
  madeBy: string | null
  madeByName: string | null
  madeAt: Date
  lastUsedAt: Date | null
}
const TRIGGER = (tx: OrgTx) => tx.fragment`
  s.id, s.workspace_id as "workspaceId", s.task_id as "taskId", s.event, s.settings->'trigger' as trigger, s.enabled, s.version, s.made_by as "madeBy",
  (select u.display_name from users u where u.id = s.made_by) as "madeByName", s.made_at as "madeAt", s.last_used_at as "lastUsedAt"`

/** The triggers of a task, in the order in which they were added: their number on the page is their place here. */
export async function triggersOfTask(tx: OrgTx, { workspaceId, taskId }: TaskKey): Promise<TriggerRow[]> {
  return await tx.named('cowork.task_triggers')<TriggerRow>`
    select ${TRIGGER(tx)} from cowork_task_starts s where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and s.task_id = ${taskId} and s.kind = 'trigger'
    order by s.created_at, s.id limit ${TASK_TRIGGER_LIMITS.perTask}`
}

export async function readTrigger(tx: OrgTx, { workspaceId, taskId }: TaskKey, id: string, opts: { lock?: boolean } = {}): Promise<TriggerRow | null> {
  const rows = await tx.named('cowork.task_trigger')<TriggerRow>`
    select ${TRIGGER(tx)} from cowork_task_starts s where s.org_id = ${tx.orgId} and s.workspace_id = ${workspaceId} and s.task_id = ${taskId} and s.id = ${id} and s.kind = 'trigger'
    ${opts.lock ? tx.fragment`for no key update of s` : tx.fragment``}`
  return rows[0] ?? null
}

/** Which of these triggers still listen, in the order in which they were added; asked again behind the lock of their task. */
export async function stillListening(tx: OrgTx, { workspaceId, taskId }: TaskKey, ids: readonly string[]): Promise<string[]> {
  const rows = await tx.named('cowork.task_triggers_still')<{ id: string }>`
    select id from cowork_task_starts where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and task_id = ${taskId} and kind = 'trigger' and enabled and id = any(${uuidArray(ids)}::uuid[]) order by created_at, id`
  return rows.map((r) => r.id)
}

export async function insertTrigger(tx: OrgTx, { workspaceId, taskId }: TaskKey, trigger: TaskTrigger, madeBy: string, now: Date): Promise<string> {
  const id = Bun.randomUUIDv7()
  await tx.named('cowork.task_trigger_add')`
    insert into cowork_task_starts (id, org_id, workspace_id, task_id, kind, settings, event, source_id, made_by, made_at, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${workspaceId}, ${taskId}, 'trigger', ${{ trigger }}::jsonb, ${trigger.type}, ${sourceIdOf(trigger)}, ${madeBy}, ${now}, ${now}, ${now})`
  return id
}

/** `madeBy`: whose rights count from now on, and since then it listens; null leaves both as they are. */
export async function changeTrigger(tx: OrgTx, id: string, { trigger, enabled, madeBy }: { trigger: TaskTrigger | null; enabled: boolean; madeBy: string | null }, now: Date): Promise<void> {
  await tx.named('cowork.task_trigger_change')`
    update cowork_task_starts set enabled = ${enabled}, version = version + 1, updated_at = ${now}
      ${trigger ? tx.fragment`, settings = ${{ trigger }}::jsonb, event = ${trigger.type}, source_id = ${sourceIdOf(trigger)}` : tx.fragment``}
      ${madeBy ? tx.fragment`, made_by = ${madeBy}, made_at = ${now}` : tx.fragment``}
    where org_id = ${tx.orgId} and id = ${id} and kind = 'trigger'`
}

export async function dropTrigger(tx: OrgTx, id: string): Promise<void> {
  await tx.named('cowork.task_trigger_remove')`delete from cowork_task_starts where org_id = ${tx.orgId} and id = ${id} and kind = 'trigger'`
}

export async function triggersUsed(tx: OrgTx, ids: readonly string[], now: Date): Promise<void> {
  if (ids.length === 0) return
  await tx.named('cowork.task_triggers_used')`update cowork_task_starts set last_used_at = ${now} where org_id = ${tx.orgId} and kind = 'trigger' and id = any(${uuidArray(ids)}::uuid[])`
}
