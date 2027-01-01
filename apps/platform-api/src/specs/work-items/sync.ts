/**
 * Keeping a spec's `tasks.md` and its work items in step (SPC-10 step 5), and where generation and sync start.
 *
 * - `reconcileSpec` compares the live document with the records under the spec's advisory lock (generation takes the
 *   same lock, so the two never interleave), applies what the document changed to the items (tasks-doc.ts's
 *   `planSync`: title, parent, requirement ids, `tasks` dependencies, checkboxes, detached lines; history source
 *   `tasks_md`), then writes what the records changed to the document in one server change (`applyServerChange`,
 *   source `work_items`: checkboxes, removed lines of canceled items, new lines of restored items and of items made
 *   on the record for the spec), and keeps the line and mark it saw in `task_ref`. The items that get a line are marked
 *   before it is written (`claimLines`), so a title changed in that second is not lost to the line's.
 * - It runs after every new revision of a `tasks.md` of a spec that has items (`onDocumentMaterialized('work-items.sync')`;
 *   a failed sync is logged and the next revision catches up, since each run compares the whole document), and in the
 *   worker's `specs.work_items.reconcile` job that a record change enqueues (queue.ts; a failure is retried).
 * - `startWorkItems` registers the sync and `onSpecsActivity('work-items.generate', ['specs.phase.approved'])`, which
 *   runs generate.ts when the tasks phase of a spec is approved, as the approver.
 *
 * Log events: `specs.work_items.sync_failed` (document id, revision), `specs.work_items.generate_failed` (spec id,
 * error name). Metrics: `specs_work_items_sync_seconds` (the issue's `specs_work_items_sync_ms`, in seconds as every histogram here), `specs_work_items_sync_conflicts_total{reason}`,
 * `specs_work_items_sync_failures_total`, `specs_work_items_generated_total`.
 */
import type { JobRegistry } from '../../jobs/registry.ts'
import { onSpecsActivity, type SpecsActivityEntry } from '../activity.ts'
import type { SpecsSource } from '../authz.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../collab/materialize.ts'
import { waitForHolds } from '../holds/waits.ts'
import { generateWorkItems } from './generate.ts'
import { lockCircles } from '../project-requests/links.ts'
import { liveTasks, planItemsOf, specTasksOf, syncDependencies, underSpecLock, writeTasksDocument, type WorkItemsEnv } from './live.ts'
import { RECONCILE_JOB } from './queue.ts'
import { lockItems } from './records.ts'
import { applyFromTasks, claimLines, setTaskRef } from './service.ts'
import { planSync, wantsLine } from './tasks-doc.ts'

export { workItemsEnv, type WorkItemsEnv } from './live.ts'

// ---- the sync ----

export interface ReconcileResult {
  /** Items changed from the document. */
  changed: number
  /** Edits written to the document. */
  written: number
}

/** The syncs that still wait for their turn, by spec: they will read what was changed until then. */
const notBegun = new WeakMap<WorkItemsEnv, Map<string, Promise<ReconcileResult>>>()

/**
 * See the file comment. Throws when the document or the database fails (the caller logs or retries). One that has not begun yet does for
 * everybody who asks for the same spec meanwhile: it compares the whole document, so thirty changes in a row need two syncs and not thirty.
 */
export async function reconcileSpec(env: WorkItemsEnv, orgId: string, specId: string): Promise<ReconcileResult> {
  const those = notBegun.get(env) ?? new Map<string, Promise<ReconcileResult>>()
  notBegun.set(env, those)
  const there = those.get(specId)
  if (there) return there
  const run = syncOf(env, orgId, specId, () => those.delete(specId))
  those.set(specId, run)
  try {
    return await run
  } finally {
    // it never got its turn
    if (those.get(specId) === run) those.delete(specId)
  }
}

async function syncOf(env: WorkItemsEnv, orgId: string, specId: string, begins: () => void): Promise<ReconcileResult> {
  const started = performance.now()
  const out = await underSpecLock(env, orgId, specId, async () => {
    begins()
    const found = await env.db.withOrg(orgId, async (tx) => {
      const spec = await specTasksOf(tx, specId)
      return spec ? { spec, items: await planItemsOf(tx, spec) } : null
    })
    if (!found || found.items.length === 0) return { changed: 0, written: 0 }
    const { spec } = found
    const tasks = await liveTasks(env, orgId, spec.documentId)
    if (!tasks) return { changed: 0, written: 0 }
    // the items that get a line now are read again under their mark; one made since then has a job of its own
    const items = found.items.some(wantsLine)
      ? await env.db.withOrg(orgId, async (tx) => {
          await claimLines(tx, { specId, documentId: spec.documentId })
          return (await planItemsOf(tx, spec)).filter((i) => i.taskRef !== null)
        })
      : found.items
    const plan = planSync({ specId, documentId: spec.documentId, tasks, items })
    const pending = new Set(plan.clearPending)

    // what the document changed, on the records
    if (plan.changes.size || plan.refs.size || pending.size || plan.dependencies.size) {
      await env.db.withOrg(orgId, async (tx) => {
        if (plan.dependencies.size) await lockCircles(tx, spec.projectId)
        await lockItems(tx, [...plan.changes.keys(), ...plan.refs.keys(), ...pending])
        for (const [id, change] of plan.changes) await applyFromTasks(tx, env.work, id, change)
        for (const [id, ref] of plan.refs) await setTaskRef(tx, id, ref, { clearPending: pending.has(id) })
        for (const id of pending) {
          if (plan.refs.has(id)) continue
          const item = items.find((i) => i.id === id)
          if (item?.taskRef) await setTaskRef(tx, id, item.taskRef, { clearPending: true })
        }
        await syncDependencies(tx, env, null, plan.dependencies)
        // IMP-2: an item that names a criterion only now may change a rule that is held
        await waitForHolds(tx, env.work, null, specId)
      })
    }

    // what the records changed, in the document
    if (plan.docOps.length === 0) return { changed: plan.changes.size, written: 0 }
    const result = await writeTasksDocument(env, orgId, spec.documentId, plan.docOps)
    const byKey = new Map(items.map((i) => [i.key, i]))
    await env.db.withOrg(orgId, async (tx) => {
      await lockItems(tx, plan.docOps.flatMap((op) => (op.kind === 'insert' ? [op.itemId] : op.kind === 'mark' ? (byKey.get(op.key)?.id ?? []) : [])))
      for (const op of plan.docOps) {
        if (op.kind === 'insert') {
          const taskId = result.inserted.get(op.itemId)
          if (taskId) await setTaskRef(tx, op.itemId, { specId, documentId: spec.documentId, taskId, mark: op.mark })
        } else if (op.kind === 'mark' && result.marked.has(op.key)) {
          const item = byKey.get(op.key)
          const ref = item && (plan.refs.get(item.id) ?? item.taskRef)
          if (item && ref) await setTaskRef(tx, item.id, { ...ref, mark: op.mark })
        }
      }
    })
    return { changed: plan.changes.size, written: result.inserted.size + result.marked.size + plan.docOps.filter((o) => o.kind === 'remove' || o.kind === 'request').length }
  })
  env.metrics?.syncSeconds?.observe({}, (performance.now() - started) / 1000)
  return out
}

/** Whether a spec has work items (the sync of its `tasks.md` has nothing to do otherwise). */
async function specHasItems(env: WorkItemsEnv, orgId: string, specId: string): Promise<boolean> {
  const rows = await env.db.withOrg(orgId, (tx) => tx.named('specs.work_items.spec_has_items')<{ yes: boolean }>`
    select exists (select 1 from work_items where org_id = ${tx.orgId} and spec_id = ${specId}) as yes`)
  return rows[0]?.yes === true
}

// ---- where they start ----

let active: WorkItemsEnv | null = null

const SOURCES: readonly SpecsSource[] = ['person', 'agent', 'automation', 'mcp', 'api']

/** Generation when the tasks phase of a spec is approved, as the approver (an activity row of `specs.phase.approved`). */
async function onPhaseApproved(env: WorkItemsEnv, entry: SpecsActivityEntry): Promise<void> {
  const data = (entry.data ?? {}) as { phase?: unknown; specId?: unknown }
  if (data.phase !== 'tasks' || typeof data.specId !== 'string' || !entry.actorUserId) return
  const source = (SOURCES as readonly string[]).includes(entry.source) ? (entry.source as SpecsSource) : 'person'
  try {
    await generateWorkItems(env, entry.orgId, data.specId, { userId: entry.actorUserId, source })
  } catch (err) {
    env.logger.warn('Work items could not be generated from tasks.md', { event: 'specs.work_items.generate_failed', spec_id: data.specId, activity_id: entry.id, error_name: err instanceof Error ? err.name : typeof err })
    throw err
  }
}

/**
 * Registers the sync after each new revision of a `tasks.md` and generation on an approved tasks phase (main.ts, where
 * the co-editing service runs). Returns a function that removes both.
 */
export function startWorkItems(env: WorkItemsEnv): () => void {
  active = env
  onDocumentMaterialized('work-items.sync', async (e) => {
    if (e.kind !== 'tasks' || !e.specId) return
    try {
      if (!(await specHasItems(env, e.orgId, e.specId))) return
      await reconcileSpec(env, e.orgId, e.specId)
    } catch (err) {
      env.metrics?.syncFailures?.inc()
      env.logger.warn('A tasks.md could not be synced with its work items', { event: 'specs.work_items.sync_failed', document_id: e.documentId, revision: e.revision, err })
    }
  })
  const stopGenerate = onSpecsActivity('work-items.generate', ['specs.phase.approved'], (entry) => onPhaseApproved(env, entry))
  return () => {
    offDocumentMaterialized('work-items.sync')
    stopGenerate()
    if (active === env) active = null
  }
}

/** The worker's `specs.work_items.reconcile` (queue.ts): the write-back of a record change; a failure is retried. */
export function registerWorkItemJobs(registry: JobRegistry): void {
  if (registry.has(RECONCILE_JOB)) return
  registry.register(RECONCILE_JOB, {
    samplePayload: { specId: '01a2273d-97a2-7000-9e62-0000000000c1' },
    async handler(payload, ctx) {
      const specId = typeof payload.specId === 'string' ? payload.specId : null
      if (!ctx.orgId || !specId) throw new Error(`${RECONCILE_JOB} needs the job's organisation and payload.specId`)
      const env = active
      if (!env) throw new Error(`${RECONCILE_JOB}: work items are not started in this process (startWorkItems)`)
      try {
        await reconcileSpec(env, ctx.orgId, specId)
      } catch (err) {
        env.metrics?.syncFailures?.inc()
        ctx.log.warn('A tasks.md could not be synced with its work items', { event: 'specs.work_items.sync_failed', spec_id: specId, attempt: ctx.attempt, err })
        throw err
      }
    },
  })
}
