/**
 * AUT-4: a person sets what looks at the messages of a task, changes it or takes it away, and answers what it asks. What a check decides starts with the rights
 * that the message had before; what a person lets run has theirs, as **Start again** has.
 */
import type { OrgTx } from '@nexgile/db'
import type { SaveTaskCheckBody, TaskCheck, TaskCheckSettings, TaskMessageReason } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { canonicalJson } from '../../http/middleware/idempotency.ts'
import { auditedBy, type Actor, type TaskStartsEnv } from '../task-starts/env.ts'
import { planStart } from '../task-starts/start.ts'
import { countOf, dropOldContents, fullNow, mayGoAtOnce, readMessage, readTask, wantsToStart, type TaskKey, type TaskRow } from '../task-starts/store.ts'
import { planChecks } from './plan.ts'
import { checkJson, moveUnchecked, readCheck, writeCheck } from './store.ts'

/** The task behind its lock: two who change its check are one after the other, and what comes in at this moment waits. */
async function locked(tx: OrgTx, key: TaskKey): Promise<TaskRow> {
  const task = await readTask(tx, key, { lock: true })
  if (!task) throw new ApiError('not_found')
  return task
}

/** Whether this person may use that model here. */
export async function checkSettings(tx: OrgTx, env: Pick<TaskStartsEnv, 'checkers'>, settings: TaskCheckSettings, userId: string): Promise<void> {
  if (settings.kind !== 'sentence') return
  const models = await env.checkers.names(tx, userId)
  if (models.length === 0) throw new ApiError('conflict', 'No model can be asked here, so a sentence cannot be answered. Ask an admin to add one, or use a script.', { details: { reason: 'no_model' } })
  if (settings.model !== null && !models.includes(settings.model)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.check.model', message: 'is not a model that you may use here' }] })
}

/** So many messages wait for their workspace now that waited for a check before. */
async function goOn(tx: OrgTx, env: TaskStartsEnv, { workspaceId }: TaskKey, moved: number, now: Date): Promise<void> {
  const isNew = moved > 0 && (await wantsToStart(tx, workspaceId, now))
  // those that waited for a runner that knows no scripts need not wait for its next try
  if (isNew || (await mayGoAtOnce(tx, workspaceId, now))) await planStart(tx, env, workspaceId, now)
}

export async function saveCheck(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, { version, check }: SaveTaskCheckBody): Promise<TaskCheck> {
  await locked(tx, key)
  const now = new Date(env.now())
  const there = await readCheck(tx, key, now)
  if ((there?.version ?? null) !== version) throw new ApiError('stale', 'Somebody changed when this task starts since you opened the page. Nothing of yours was saved.', { details: { field: 'version' } })
  if (there && canonicalJson(there.settings) === canonicalJson(check)) return checkJson(tx, key, there)
  await checkSettings(tx, env, check, actor.userId)
  // the messages before the check, as everywhere
  const moved = await moveUnchecked(tx, key, check.kind === 'sentence' ? 'checking' : 'waiting')
  await writeCheck(tx, key, there, check, actor.userId, now)
  if (check.kind === 'sentence') await planChecks(tx, env, key, now)
  else await goOn(tx, env, key, moved, now)
  const changed = there ? Object.keys(check).filter((name) => canonicalJson((check as Record<string, unknown>)[name]) !== canonicalJson((there.settings as Record<string, unknown>)[name])).map((name) => COLUMN[name as keyof typeof COLUMN]) : []
  await env.audit.record(
    {
      action: there ? 'workspace.task_check_changed' : 'workspace.task_check_added', orgId: tx.orgId, ...auditedBy(actor), target: { type: 'workspace', id: key.workspaceId }, outcome: 'success',
      // never the sentence or the name of the file: they are words of a person
      details: { task_id: key.taskId, kind: check.kind, not_sure: check.notSure, failed: check.failed, ...(check.kind === 'script' ? { network: check.network } : {}), ...(there ? { changed: changed.sort() } : {}) },
    },
    tx,
  )
  return checkJson(tx, key, (await readCheck(tx, key, now))!)
}
/** The settings as the audit log names them. */
const COLUMN = { kind: 'kind', sentence: 'sentence', model: 'model', monthUsd: 'month_usd', script: 'script', network: 'network', notSure: 'not_sure', failed: 'failed' } as const

/** From now on everything that comes in starts the task again; what waits for an answer of a model goes on, and what asks a person asks still. */
export async function removeCheck(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey): Promise<void> {
  await locked(tx, key)
  const now = new Date(env.now())
  const there = await readCheck(tx, key, now)
  if (!there) throw new ApiError('not_found')
  const moved = await moveUnchecked(tx, key, 'waiting')
  await tx.named('cowork.task_check_remove')`delete from cowork_task_checks where org_id = ${tx.orgId} and workspace_id = ${key.workspaceId} and task_id = ${key.taskId}`
  await goOn(tx, env, key, moved, now)
  await env.audit.record({ action: 'workspace.task_check_removed', orgId: tx.orgId, ...auditedBy(actor), target: { type: 'workspace', id: key.workspaceId }, outcome: 'success', details: { task_id: key.taskId, kind: there.settings.kind } }, tx)
}

const SKIPPED_BY_CHECK: ReadonlySet<string> = new Set(['check_no', 'check_unsure', 'check_failed', 'questions_full'] satisfies TaskMessageReason[])

/** A limit of the task that would skip a message at once: whoever pressed the button hears it now. */
export function checkRoom(task: TaskRow, now: number): void {
  if (!task.enabled) throw new ApiError('task_off', 'This task is switched off. Switch it on first.')
  const full = fullNow(task.full, now)
  if (full && !full.waits) throw new ApiError('conflict', 'A limit of this task is reached, so it starts nothing now. Raise the limit for today, or wait.', { details: { reason: full.reason } })
}

/** A person says whether a message starts a run that the check was not sure of, or that it could not look at. */
export async function decide(tx: OrgTx, env: TaskStartsEnv, actor: Actor, key: TaskKey, messageId: string, run: boolean): Promise<void> {
  const task = await locked(tx, key)
  const message = await readMessage(tx, key, messageId)
  if (!message) throw new ApiError('not_found')
  const notAsked = () => new ApiError('conflict', 'This message does not wait for an answer.', { details: { reason: 'not_asked' } })
  if (message.state !== 'asking') {
    // one that the check itself skipped was run by somebody all the same, and never asked anybody
    if (message.decidedAt === null || SKIPPED_BY_CHECK.has(message.reason ?? '')) throw notAsked()
    // the same answer once more, of whoever it is, is the answer that was given
    if ((message.reason === 'person_no') === !run) return
    throw new ApiError('conflict', 'Somebody answered this already, otherwise than you.', { details: { reason: 'answered' } })
  }
  const now = new Date(env.now())
  if (run) checkRoom(task, now.getTime())
  const n = countOf(await tx.named('cowork.task_message_decided')`
    update cowork_task_messages set state = ${run ? 'waiting' : 'skipped'}, reason = ${run ? null : 'person_no'}, ended_at = ${run ? null : now}, decided_by = ${actor.userId}, decided_at = ${now},
      in_name_of = case when ${run}::boolean then ${actor.userId}::uuid else in_name_of end
    where org_id = ${tx.orgId} and id = ${messageId} and state = 'asking'`)
  // its week ended at this moment
  if (n === 0) throw notAsked()
  if (!run) await dropOldContents(tx, key.workspaceId, [key.taskId])
  else if (await wantsToStart(tx, key.workspaceId, now)) await planStart(tx, env, key.workspaceId, now)
  env.metrics.taskMessages.inc({ outcome: run ? 'let_run' : 'skipped' })
  await env.audit.record(
    { action: 'workspace.task_question_answered', orgId: tx.orgId, ...auditedBy(actor), target: { type: 'workspace', id: key.workspaceId }, outcome: 'success', details: { task_id: key.taskId, message_id: messageId, ...(message.number === null ? {} : { number: message.number }), run } },
    tx,
  )
}
