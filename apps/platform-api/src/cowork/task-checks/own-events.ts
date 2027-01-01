/**
 * AUT-4: a task that looks at GitHub from inside its workspace (**Also run on a GitHub event**) has a check too. The workspace knows from the answer about its tasks which of
 * them have one (`checked`, `task-starts/runner.ts`), starts nothing by itself then, and tells here what it saw: the runner event `task_event.seen`. From there it goes the way
 * of every message: it gets a number, is looked at, stands in the list, and comes back to the workspace as a start with the event's mark.
 *
 * - It runs with the rights of the person who saved the check, for whoever may see and change that is who answers for what starts.
 * - A trigger of the task may see the same event on the platform (AUT-3). Both know it by its mark, and the one that comes second starts nothing.
 * - When the check was taken away in the meantime, it starts the task as if there had been none.
 * - While the switch `cloud.task_starts` is off it starts nothing, as everything else from outside.
 */
import { createHash } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { TaskEventSeenData } from '@nexgile/platform-client/internal'
import type { z } from 'zod'
import { registerRunnerEventSink } from '../../modules/runners/event-sinks.ts'
import { isOn, type TaskStartsEnv } from '../task-starts/env.ts'
import { planLimitNotice } from '../task-starts/limit-notices.ts'
import { planAfter } from '../task-starts/start.ts'
import { addMessages, dropOldContents, fullNow, readTask, seenOtherwise, type TaskKey } from '../task-starts/store.ts'
import { contentOf, titleFor } from '../task-triggers/event.ts'
import { readCheck } from './store.ts'

export type SeenEvent = z.infer<typeof TaskEventSeenData>
/** The event as the platform's triggers call it. */
const TYPES = { pr_opened: 'pr_opened', pr_updated: 'pr_updated', pr_merged: 'pr_merged', pr_draft: 'pr_draft', ci_finished: 'ci_finished', push: 'code_push', release_published: 'release_published' } as const satisfies Record<SeenEvent['kind'], string>

/** False: there is no such task any more, it is off, or it knows the event already. */
export async function takeSeenEvent(tx: OrgTx, env: Pick<TaskStartsEnv, 'queue' | 'metrics' | 'now' | 'flags'>, workspaceId: string, seen: SeenEvent): Promise<boolean> {
  if (!isOn(env, tx.orgId)) return false
  const key: TaskKey = { workspaceId, taskId: seen.taskId }
  const task = await readTask(tx, key, { lock: true })
  if (!task?.enabled) return false
  const now = new Date(env.now())
  if (seen.mark && (await seenOtherwise(tx, key, [seen.mark], 'event', now)).size > 0) {
    env.metrics.taskMessages.inc({ outcome: 'repeated' })
    return false
  }
  const type = TYPES[seen.kind]
  const content = contentOf({ type, fields: { title: seen.title, ...seen.fields }, mark: seen.mark ?? null })
  const check = await readCheck(tx, key, now)
  const [owner] = await tx.named('cowork.task_event_owner')<{ userId: string | null }>`select owner_user_id as "userId" from workspaces where id = ${workspaceId} and org_id = ${tx.orgId}`
  const { taken, skipped, ...next } = await addMessages(tx, key, [{
    kind: 'event', trigger: { startId: null, event: type, why: [], subject: null, chainDepth: 0 }, title: titleFor(seen.title), content, bytes: Buffer.byteLength(JSON.stringify(content)),
    keyHash: createHash('sha256').update(`event:${seen.key}`).digest('hex'), inNameOf: check?.madeBy ?? owner?.userId ?? null,
  }], now, fullNow(task.full, now.getTime()))
  await planLimitNotice(tx, env, key, task.toldAt, skipped, now)
  await dropOldContents(tx, workspaceId, [key.taskId])
  await planAfter(tx, env, key, next, now)
  const [one] = taken
  env.metrics.taskMessages.inc({ outcome: one?.result !== 'taken' ? 'too_many' : one.repeated ? 'repeated' : one.skipped ? 'skipped' : 'taken' })
  return one?.result === 'taken' && !one.repeated
}

export function registerSeenEventSink(envOf: () => Pick<TaskStartsEnv, 'queue' | 'metrics' | 'now' | 'flags'>): () => void {
  return registerRunnerEventSink(['task_event.seen'], async (event, ctx) => void (await takeSeenEvent(ctx.tx, envOf(), ctx.workspaceId, event.data as unknown as SeenEvent)))
}
