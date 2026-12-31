/**
 * The live side of work items (SPC-10 steps 4 and 5), shared by generation (generate.ts) and sync (sync.ts): the
 * service env, the spec's advisory lock, its `tasks.md` and items, reading the live document and writing it in one
 * server change, and the `tasks` dependencies a document's `_Depends:_` lines name.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { projectRequestKey } from '@nexgile/platform-client'
import { readSpecTasks, type SpecTaskNode } from '@nexgile/spec-editor'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import { createSpecsNotifier } from '../../notifications/producers.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { applyServerChange, readLiveDocument, ServerChangeStoredError } from '../collab/index.ts'
import { ownersOf } from '../../trackers/sync/rules.ts'
import { pairsNow } from './records.ts'
import { uuidArray } from './rules.ts'
import { scopeOn } from '../scope/flag.ts'
import { addDependency, removeDependency, type WorkItemActor, type WorkItemsContext } from './service.ts'
import { applyDocOps, type DocOp, type DocOpsResult, type PlanItem, type StoredTaskRef } from './tasks-doc.ts'

/** What generation and sync need: the database, the service context, the log, metrics, and the live documents. */
export interface WorkItemsEnv {
  db: Db
  work: WorkItemsContext
  logger: Pick<Logger, 'info' | 'warn'>
  metrics?: {
    syncSeconds?: Pick<Histogram, 'observe'>
    syncConflicts?: Pick<Counter, 'inc'>
    syncFailures?: Pick<Counter, 'inc'>
    generated?: Pick<Counter, 'inc'>
  }
  /** SPC-02's server change (tests put a failing one in). */
  applyServerChange?: typeof applyServerChange
  readLiveDocument?: typeof readLiveDocument
  /** SCP-11: whether "not now" keeps a requirement out of the items (`specs.scope`); absent: it does. */
  scopeOn?: (orgId: string, userId: string | null) => boolean
}

/** The env of this process's routes, jobs and handlers. */
export function workItemsEnv(deps: AppDeps): WorkItemsEnv {
  const m = deps.metrics
  return {
    db: deps.db,
    scopeOn: (orgId, userId) => scopeOn(deps.flags, orgId, userId),
    work: {
      audit: deps.auditSink,
      now: deps.now,
      onLimit: (limit) => m.specsLimitReached.inc({ limit }),
      onActivityJob: (subscriber) => m.specsActivityJobsEnqueued.inc({ subscriber }),
      rateLimits: deps.rateLimitStore,
      logger: deps.logger,
      notifier: createSpecsNotifier(deps.notifier),
    },
    logger: deps.logger,
    metrics: { syncSeconds: m.specsWorkItemsSyncSeconds, syncConflicts: m.specsWorkItemsSyncConflicts, syncFailures: m.specsWorkItemsSyncFailures, generated: m.specsWorkItemsGenerated },
  }
}

// ---- the spec's lock, document and items ----

/** How many specs one process generates or syncs at the same moment: each holds a connection for its lock, and its work needs a second one. */
const AT_ONCE = 3
let working = 0
const waiting: Array<() => void> = []
/** The last one in the line of each spec. */
const lines = new Map<string, Promise<unknown>>()

/**
 * Its turn in this process, before it asks the database for anything: a connection that waits for a lock is one fewer for the whole service. When
 * ten waited like that, the one that had the lock found none for its work, and everybody was answered 503 until they gave up.
 */
async function inTurn<T>(specId: string, run: () => Promise<T>): Promise<T> {
  const before = lines.get(specId)
  const mine = (async () => {
    await before?.catch(() => undefined)
    if (working >= AT_ONCE) await new Promise<void>((go) => waiting.push(go))
    else working++
    try {
      return await run()
    } finally {
      // the place goes to the next one, or is free
      const next = waiting.shift()
      if (next) next()
      else working--
    }
  })()
  lines.set(specId, mine)
  try {
    return await mine
  } finally {
    if (lines.get(specId) === mine) lines.delete(specId)
  }
}

/**
 * Runs `fn` while this transaction holds the spec's advisory lock (generation and sync of one spec, one at a time,
 * across instances; in this process they stand in line for it without a connection). `fn` uses transactions of its own, so what it
 * writes commits before the document changes.
 */
export function underSpecLock<T>(env: WorkItemsEnv, orgId: string, specId: string, fn: () => Promise<T>): Promise<T> {
  return inTurn(specId, () =>
    env.db.withOrg(
      orgId,
      async (tx) => {
        await tx.named('specs.work_items.spec_lock')`select pg_advisory_xact_lock(hashtextextended(${`specs.work-items:${specId}`}, 0))`
        return fn()
      },
      { name: 'specs.work_items.spec_lock' },
    ),
  )
}

export interface SpecTasks {
  specId: string
  projectId: string
  projectKey: string
  documentId: string
}

/** The spec's live `tasks.md` and its project, or null (no such spec, deleted, archived project, no tasks document). */
export async function specTasksOf(tx: OrgTx, specId: string): Promise<SpecTasks | null> {
  const rows = await tx.named('specs.work_items.spec_tasks')<SpecTasks>`
    select s.id as "specId", s.project_id as "projectId", p.key as "projectKey", d.id as "documentId"
    from specs s
    join spec_projects p on p.id = s.project_id and p.org_id = s.org_id
    join spec_documents d on d.spec_id = s.id and d.org_id = s.org_id and d.kind = 'tasks' and d.deleted_at is null
    where s.id = ${specId} and s.org_id = ${tx.orgId} and s.deleted_at is null and p.archived_at is null
    order by d.created_at limit 1`
  return rows[0] ?? null
}

/** The spec's items a sync looks at: those of its `tasks.md`, and those made on the record that have no line yet. */
export async function planItemsOf(tx: OrgTx, spec: SpecTasks): Promise<PlanItem[]> {
  const rows = await tx.named('specs.work_items.plan_items')<{
    id: string
    number: number
    status: PlanItem['status']
    title: string
    parentId: string | null
    requirementIds: string[] | null
    taskRef: StoredTaskRef | null
    pendingLink: boolean
    detached: boolean
    requests: string[] | null
    ticketOwners: Record<string, unknown> | null
    holds: boolean
    waitsFor: string[] | null
  }>`
    select id, number, status, title, parent_id as "parentId", requirement_ids::text[] as "requirementIds", task_ref as "taskRef",
           pending_link as "pendingLink", detached_at is not null as detached,
           (select array_agg(r.number::text order by r.number) from project_requests r where r.org_id = ${tx.orgId} and r.item_id = work_items.id and r.state in ('sent', 'accepted', 'done')) as requests,
           (select ts.owners from ${pairsNow(tx)} where tl.org_id = ${tx.orgId} and tl.item_id = work_items.id and tl.state = 'linked') as "ticketOwners",
           exists (select 1 from spec_rule_holds h where h.org_id = ${tx.orgId} and h.item_id = work_items.id) as holds,
           (select array_agg(d.waits_for_id::text order by d.waits_for_id) from work_item_dependencies d where d.org_id = ${tx.orgId} and d.item_id = work_items.id and d.origin = 'tasks') as "waitsFor"
    from work_items
    where org_id = ${tx.orgId} and spec_id = ${spec.specId}
      and ((task_ref->>'documentId') = ${spec.documentId} or (task_ref is null and status <> 'canceled'))
    order by number`
  return rows.map(({ ticketOwners, ...r }) => ({ ...r, statusInTicket: ticketOwners !== null && ownersOf(ticketOwners).status === 'jira', key: `${spec.projectKey}-${r.number}`, requirementIds: r.requirementIds ?? [], waitsFor: r.waitsFor ?? [], requests: (r.requests ?? []).map((n) => projectRequestKey(spec.projectKey, Number(n))) }))
}

/** The task lines of the live document, without those of a suggestion nobody has accepted yet (null when it is gone). */
export async function liveTasks(env: WorkItemsEnv, orgId: string, documentId: string): Promise<SpecTaskNode[] | null> {
  const read = env.readLiveDocument ?? readLiveDocument
  return read(orgId, documentId, ({ doc, adapter, kind }) => readSpecTasks(adapter.read(doc, kind)).filter((task) => !task.waiting))
}

/** One server change of the document carrying out `ops` (source `work_items`); what was written. */
export async function writeTasksDocument(env: WorkItemsEnv, orgId: string, documentId: string, ops: readonly DocOp[], actorUserId?: string): Promise<DocOpsResult> {
  let result: DocOpsResult = { inserted: new Map(), linked: new Set(), marked: new Map() }
  if (ops.length === 0) return result
  const apply = env.applyServerChange ?? applyServerChange
  try {
    await apply(orgId, documentId, { kind: 'work_items', ...(actorUserId ? { actorUserId } : {}) }, ({ doc, adapter, kind }) => {
      adapter.edit(
        doc,
        kind,
        (tr) => {
          result = applyDocOps(tr, ops)
        },
        'work_items',
      )
    })
  } catch (err) {
    // stored and broadcast already; only its Markdown copy follows later
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
  return result
}

/**
 * Makes each item's `tasks` dependencies the ones its `_Depends:_` line names: adds the missing (a loop or the limit
 * is counted as a conflict and left out) and removes the others of origin `tasks`; dependencies added on the record
 * stay.
 */
export async function syncDependencies(tx: OrgTx, env: WorkItemsEnv, actor: WorkItemActor | null, wanted: ReadonlyMap<string, readonly string[]>): Promise<void> {
  if (wanted.size === 0) return
  const ids = [...wanted.keys()]
  const rows = await tx.named('specs.work_items.tasks_dependencies')<{ itemId: string; waitsForId: string }>`
    select item_id as "itemId", waits_for_id as "waitsForId" from work_item_dependencies
    where org_id = ${tx.orgId} and item_id = any(${uuidArray(ids)}::uuid[]) and origin = 'tasks'`
  const current = new Map<string, Set<string>>()
  for (const r of rows) (current.get(r.itemId) ?? current.set(r.itemId, new Set()).get(r.itemId)!).add(r.waitsForId)
  for (const [itemId, waits] of wanted) {
    const have = current.get(itemId) ?? new Set<string>()
    for (const other of waits) {
      if (have.has(other)) continue
      try {
        await addDependency(tx, env.work, actor, itemId, other, 'tasks', { source: 'tasks_md' })
      } catch (err) {
        if (!(err instanceof ApiError) || (err.code !== 'dependency_cycle' && err.code !== 'limit_reached')) throw err
        env.metrics?.syncConflicts?.inc({ reason: err.code })
        env.logger.info('A dependency of tasks.md was left out', { event: 'specs.work_items.sync_conflict', item_id: itemId, reason: err.code })
      }
    }
    for (const other of have) if (!waits.includes(other)) await removeDependency(tx, env.work, actor, itemId, other, { source: 'tasks_md', origin: 'tasks' })
  }
}
