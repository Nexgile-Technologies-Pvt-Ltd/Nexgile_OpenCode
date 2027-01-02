/**
 * Generation (SPC-10 step 4): an item for each task line of a spec's `tasks.md` that has none, with its `_Item:` line.
 * It runs when the tasks phase of a spec is approved (sync.ts's `onSpecsActivity` handler, as the approver), when an
 * editor chooses "Create work items" in the tasks document (`POST …/specs/:specId/work-items/generate`), and for Quick
 * specs on that click only.
 *
 * Under the spec's advisory lock (sync takes it too):
 * 1. read the live document and the spec's items; tasks-doc.ts's `planGeneration` says which lines have no item;
 * 2. in one transaction that commits first, each line that a stopped run already made an item for (`pending_link`,
 *    same `task_ref.taskId`) is matched to it, and every other line gets a new item: title, parent from the nesting,
 *    requirement ids, purpose from the line's other lines, status from its checkbox, type from the spec, history source
 *    `tasks_md` (and "copied from NEX-2" when its `_Item:` line named another item's key), `pending_link = true`;
 * 3. one server change writes every new `_Item:` line (`setTaskMeta`, source `work_items`);
 * 4. a last transaction clears `pending_link`, detaches pending items whose line is gone, and resolves the `_Depends:_`
 *    lines to `tasks` dependencies; items that change a rule wait for the tests that hold it (IMP-2, holds/waits.ts).
 * SCP-11: a line that is only for requirements that are "not now" gets no item (`notNow` says how many); once one of them
 * is sorted again, the next run makes it.
 * Running it twice makes nothing new. A run that stops between 2 and 3 (a crash, a failed server change) leaves pending
 * items that the job's retry, or the next click, links instead of making new ones, so no item is made twice.
 */
import { ApiError } from '../../http/errors.ts'
import { waitForHolds } from '../holds/waits.ts'
import { lockCircles } from '../project-requests/links.ts'
import { NOTHING_NOT_NOW, notNowOfSpec } from '../scope/not-now.ts'
import { touchProject } from '../store.ts'
import { liveTasks, planItemsOf, specTasksOf, syncDependencies, underSpecLock, writeTasksDocument, type WorkItemsEnv } from './live.ts'
import { keyOf, lockItems } from './records.ts'
import { applyFromTasks, createWorkItem, linesWritten, setTaskRef, type ManyItems, type WorkItemActor } from './service.ts'
import type { TaskStateChar } from '@nexgile/spec-editor'
import { linkLines, planGeneration, type DocOp } from './tasks-doc.ts'

export interface GenerateResult {
  /** The keys of the items made, in document order. */
  created: string[]
  /** Lines linked to items a stopped run had made. */
  linked: number
  /** Lines left out, because everything they are for is "not now". */
  notNow: number
}

/** See the file comment. 404 when the spec, its project or its `tasks.md` is gone. */
export async function generateWorkItems(env: WorkItemsEnv, orgId: string, specId: string, actor: WorkItemActor): Promise<GenerateResult> {
  const result = await underSpecLock(env, orgId, specId, async () => {
    const found = await env.db.withOrg(
      orgId,
      async (tx) => {
        const spec = await specTasksOf(tx, specId)
        if (!spec) return null
        const notNow = (env.scopeOn?.(orgId, actor.userId) ?? true) ? await notNowOfSpec(tx, specId) : NOTHING_NOT_NOW
        return { spec, items: await planItemsOf(tx, spec), notNow }
      },
      { userId: actor.userId },
    )
    if (!found) throw new ApiError('not_found', 'This spec has no tasks document.')
    const { spec } = found
    const tasks = await liveTasks(env, orgId, spec.documentId)
    if (!tasks) throw new ApiError('not_found', 'This spec has no tasks document.')
    const plan = planGeneration(tasks, found.items, found.notNow)
    const links = linkLines(tasks, found.items)

    // 2. the items, committed before the document names them
    const keyOfTask = new Map<string, string>()
    for (const [taskId, item] of links.itemOfTask) keyOfTask.set(taskId, item.key)
    for (const { task, item } of plan.relink) keyOfTask.set(task.id, item.key)
    const made = plan.create.length
      ? await env.db.withOrg(
          orgId,
          async (tx) => {
            const out: Array<{ id: string; key: string; taskId: string; mark: TaskStateChar }> = []
            const many: ManyItems = {}
            for (const n of plan.create) {
              const parent = n.parentTaskId ? keyOfTask.get(n.parentTaskId) : undefined
              const row = await createWorkItem(
                tx,
                env.work,
                actor,
                spec.projectId,
                {
                  title: n.title,
                  specId,
                  status: n.status,
                  ...(parent ? { parent } : {}),
                  ...(n.requirementIds.length ? { requirementIds: n.requirementIds } : {}),
                  ...(n.purpose ? { description: { purpose: n.purpose } } : {}),
                },
                { taskRef: { specId, documentId: spec.documentId, taskId: n.task.id, mark: n.task.state }, pendingLink: true, source: 'tasks_md', many, ...(n.copiedFrom ? { copiedFrom: n.copiedFrom } : {}) },
              )
              const key = keyOf(row)
              keyOfTask.set(n.task.id, key)
              out.push({ id: row.id, key, taskId: n.task.id, mark: n.task.state })
            }
            await touchProject(tx, spec.projectId, new Date(env.work.now()))
            return out
          },
          { userId: actor.userId },
        )
      : []

    // 3. the `_Item:` lines, in one server change
    const ops: DocOp[] = [...plan.relink.map(({ task, item }) => ({ kind: 'link' as const, taskId: task.id, key: item.key })), ...made.map((m) => ({ kind: 'link' as const, taskId: m.taskId, key: m.key }))]
    const written = (await writeTasksDocument(env, orgId, spec.documentId, ops, actor.userId)).linked

    // 4. the links are made: pending cleared, pending items without a line detached, `_Depends:` resolved
    await env.db.withOrg(
      orgId,
      async (tx) => {
        await lockCircles(tx, spec.projectId)
        await lockItems(tx, [...plan.relink.map(({ item }) => item.id), ...made.map((m) => m.id), ...plan.orphanedPending.map((item) => item.id)])
        await linesWritten(tx, [
          ...plan.relink.filter(({ item }) => written.has(item.key)).map(({ task, item }) => ({ id: item.id, ref: { specId, documentId: spec.documentId, taskId: task.id, mark: task.state } })),
          ...made.filter((m) => written.has(m.key)).map((m) => ({ id: m.id, ref: { specId, documentId: spec.documentId, taskId: m.taskId, mark: m.mark } })),
        ])
        for (const item of plan.orphanedPending) {
          if (item.taskRef) await setTaskRef(tx, item.id, item.taskRef, { clearPending: true })
          await applyFromTasks(tx, env.work, item.id, { detached: true })
        }
        const itemOfTask = new Map<string, string>()
        for (const [taskId, item] of links.itemOfTask) itemOfTask.set(taskId, item.id)
        for (const { task, item } of plan.relink) if (written.has(item.key)) itemOfTask.set(task.id, item.id)
        for (const m of made) if (written.has(m.key)) itemOfTask.set(m.taskId, m.id)
        const wanted = new Map<string, string[]>()
        for (const task of tasks) {
          const id = itemOfTask.get(task.id)
          if (!id) continue
          const waits = [...new Set(task.depends.map((dep) => itemOfTask.get(dep)).filter((other): other is string => !!other && other !== id))]
          wanted.set(id, waits)
        }
        await syncDependencies(tx, env, actor, wanted)
        await waitForHolds(tx, env.work, actor, specId)
      },
      { userId: actor.userId },
    )
    return { created: made.map((m) => m.key), linked: plan.relink.filter(({ item }) => written.has(item.key)).length, notNow: plan.notNow }
  })
  if (result.created.length) env.metrics?.generated?.inc({}, result.created.length)
  env.logger.info('Work items generated from tasks.md', { event: 'specs.work_items.generated', spec_id: specId, created: result.created.length, linked: result.linked, not_now: result.notNow })
  return result
}
