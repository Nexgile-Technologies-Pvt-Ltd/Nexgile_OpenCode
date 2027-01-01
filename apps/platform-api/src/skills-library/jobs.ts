/**
 * The Skills Library's jobs (SAG-03 step 6 and "Retention"):
 *
 * - `skills.library_changed` `{ all: true }` or `{ workspaceIds, round? }`: enqueued in the transaction of a change
 *   that alters what cloud runners load (an approval, a deprecation, a For everyone change, an install or uninstall in
 *   a workspace), so it exists only if the change commits. It calls the runner channel `skills:syncLibrary` of each
 *   affected workspace that is running, with `wake: false` (a stopped runner syncs when it starts), and logs
 *   `skills.sync_pushed`. A runner that timed out or dropped the connection gets one more job 30 seconds later (three
 *   rounds at most); a refusal or a stopped workspace is not tried again (the runner also syncs every 6 hours).
 * - `skills.retention` (daily): deletes the versions rejected more than 30 days ago. The system task
 *   `retention.sweep` finds them across organisations (organisation, skill and version only, in batches of 500), and
 *   each organisation's are deleted in its own `Db.withOrg`, where the review and the date are checked again: PLT-17's
 *   `ObjectsService.delete` for the tar, then the version row. A deprecated skill keeps its versions for the audit trail.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import type { PlatformCallActingFor } from '@nexgile/platform-client/internal'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import { RunnerCallError, type RunnerCallDeps } from '../modules/runners/call-runner.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'

export const LIBRARY_CHANGED_JOB = 'skills.library_changed'
export const LIBRARY_RETENTION_JOB = 'skills.retention'
/** The `PLATFORM_SERVICES` entry the runner calls go out as. */
export const SKILLS_SERVICE = 'skills'
export const SYNC_LIBRARY_CHANNEL = 'skills:syncLibrary'
export const SYNC_ACTING_FOR: PlatformCallActingFor = { automation: 'skills-library' }
export const SYNC_TIMEOUT_MS = 30_000
/** Rounds of `skills.library_changed` for runners that did not answer. */
export const SYNC_ROUNDS = 3
const SYNC_RETRY_MS = 30_000
const SYNC_CONCURRENCY = 8

export const REJECTED_RETENTION_DAYS = 30
const BATCH = 500

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Enqueues only inside the change's transaction, so it never opens a connection of its own. */
const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('skills.library_changed is enqueued in the transaction of the change only')
    },
  }),
)

/** Which cloud workspaces a change reaches: every one of the organisation, or some. */
export type LibraryChangeTargets = { all: true } | { workspaceIds: readonly string[] }

export async function enqueueLibraryChanged(tx: OrgTx | (Tx & { orgId: string }), targets: LibraryChangeTargets, opts: { round?: number; runAt?: Date } = {}): Promise<void> {
  const payload: Record<string, unknown> = 'all' in targets ? { all: true } : { workspaceIds: [...new Set(targets.workspaceIds)].sort() }
  if (Array.isArray(payload.workspaceIds) && payload.workspaceIds.length === 0) return
  if (opts.round && opts.round > 1) payload.round = opts.round
  await IN_TX.enqueue({ kind: LIBRARY_CHANGED_JOB, orgId: tx.orgId, payload, maxAttempts: 3, ...(opts.runAt ? { runAt: opts.runAt } : {}) }, tx)
}

function targetsOf(payload: Record<string, unknown>): LibraryChangeTargets {
  if (payload.all === true) return { all: true }
  const ids = payload.workspaceIds
  if (Array.isArray(ids) && ids.length <= 10_000 && ids.every((id) => typeof id === 'string' && UUID.test(id))) return { workspaceIds: ids as string[] }
  throw new Error(`${LIBRARY_CHANGED_JOB} needs all: true or workspaceIds`)
}

export interface LibraryJobsDeps {
  runnerCalls: Pick<RunnerCallDeps, 'callRunner'>
  objects: Pick<ObjectsService, 'delete'>
}

/** The running workspaces a change reaches, and the machines of their threads (MCH-1), which have the same Skills. */
async function runningWorkspaces(db: Db, orgId: string, targets: LibraryChangeTargets): Promise<string[]> {
  const all = 'all' in targets
  const ids = all ? [] : [...targets.workspaceIds]
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('skills_library.running_workspaces')<{ id: string }>`
      select id from workspaces
      where org_id = ${orgId} and state = 'running' and kind not in ('environment_build', 'code_index') and (${all}::boolean or coalesce(thread_of, id) = any(${`{${ids.join(',')}}`}::uuid[]))
      order by id`,
    { name: 'skills_library.running_workspaces' },
  )
  return rows.map((r) => r.id)
}

/** `skills.library_changed`: `skills:syncLibrary` on each affected running workspace. */
export async function pushLibraryChange(deps: LibraryJobsDeps, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'now'>, payload: Record<string, unknown>): Promise<{ workspaces: number; failed: number; retry: string[] }> {
  if (!ctx.orgId) throw new Error(`${LIBRARY_CHANGED_JOB} needs the job's organisation`)
  const orgId = ctx.orgId
  const round = typeof payload.round === 'number' && Number.isInteger(payload.round) && payload.round >= 1 ? payload.round : 1
  const ids = await runningWorkspaces(ctx.db, orgId, targetsOf(payload))
  const retry: string[] = []
  let failed = 0
  let next = 0
  const worker = async () => {
    while (next < ids.length) {
      const workspaceId = ids[next++]!
      try {
        await deps.runnerCalls.callRunner({ orgId, workspaceId }, SYNC_LIBRARY_CHANNEL, [], { service: SKILLS_SERVICE, actingFor: SYNC_ACTING_FOR, wake: false, timeoutMs: SYNC_TIMEOUT_MS })
      } catch (err) {
        failed++
        const reason = err instanceof RunnerCallError ? err.reason : 'error'
        if (reason === 'timeout' || reason === 'disconnected' || reason === 'runner_error') retry.push(workspaceId)
        ctx.log.warn('Library change not pushed to a runner', { event: 'skills.sync_push_failed', org_id: orgId, workspace_id: workspaceId, reason, detail: err instanceof RunnerCallError ? err.detail : null, round })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(SYNC_CONCURRENCY, ids.length) }, worker))
  ctx.log.info('Library change pushed to running workspaces', { event: 'skills.sync_pushed', org_id: orgId, workspaces: ids.length, failed, round })
  return { workspaces: ids.length, failed, retry: round < SYNC_ROUNDS ? retry.sort() : [] }
}

const uuidArray = (ids: readonly string[]): string => {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('skills library: not an id')
  return `{${ids.join(',')}}`
}
const intArray = (ns: readonly number[]): string => `{${ns.map((n) => Math.trunc(n)).join(',')}}`

/** Deletes the versions rejected more than 30 days before `nowMs` (the tar, then the row); returns how many. */
export async function sweepRejectedVersions(db: Db, objects: Pick<ObjectsService, 'delete'>, nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - REJECTED_RETENTION_DAYS * 86_400_000)
  let deleted = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('skills_library.rejected_due')<{ org_id: string; skill_id: string; version: number }>`
        select org_id, skill_id, version from library_skill_versions
        where review = 'rejected' and reviewed_at < ${cutoff} order by reviewed_at limit ${BATCH}`,
      { name: 'skills_library.rejected_due' },
    )
    if (due.length === 0) return deleted
    const byOrg = new Map<string, Array<{ skillId: string; version: number }>>()
    for (const r of due) byOrg.set(r.org_id, [...(byOrg.get(r.org_id) ?? []), { skillId: r.skill_id, version: r.version }])
    let round = 0
    for (const [orgId, versions] of byOrg) {
      round += await db.withOrg(
        orgId,
        async (tx) => {
          const rows = await tx.named('skills_library.rejected_lock')<{ skill_id: string; version: number; object_id: string }>`
            select v.skill_id, v.version, v.object_id
            from library_skill_versions v
              join unnest(${uuidArray(versions.map((v) => v.skillId))}::uuid[], ${intArray(versions.map((v) => v.version))}::int[]) as d(skill_id, version)
                on d.skill_id = v.skill_id and d.version = v.version
            where v.org_id = ${orgId} and v.review = 'rejected' and v.reviewed_at < ${cutoff}
            for update of v`
          for (const r of rows) {
            await objects.delete(tx, orgId, r.object_id)
            await tx.named('skills_library.rejected_delete')`
              delete from library_skill_versions where org_id = ${orgId} and skill_id = ${r.skill_id} and version = ${r.version}`
          }
          return rows.length
        },
        { name: 'skills_library.rejected_delete' },
      )
    }
    deleted += round
    if (round === 0) return deleted
  }
}

export function registerSkillsLibraryJobs(registry: JobRegistry, deps: () => LibraryJobsDeps): void {
  if (!registry.has(LIBRARY_CHANGED_JOB)) {
    registry.register(LIBRARY_CHANGED_JOB, {
      samplePayload: { workspaceIds: ['0195d8a4-6c1e-7a00-8000-000000000001'] },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const { retry } = await pushLibraryChange(deps(), ctx, payload)
        if (retry.length === 0 || !ctx.orgId) return
        const round = (typeof payload.round === 'number' ? payload.round : 1) + 1
        const orgId = ctx.orgId
        await ctx.db.withOrg(orgId, (tx) => enqueueLibraryChanged(tx, { workspaceIds: retry }, { round, runAt: new Date(ctx.now().getTime() + SYNC_RETRY_MS) }), { name: 'skills_library.sync_retry' })
      },
    })
  }
  if (!registry.has(LIBRARY_RETENTION_JOB)) {
    registry.register(LIBRARY_RETENTION_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const deleted = await sweepRejectedVersions(ctx.db, deps().objects, ctx.now().getTime())
        ctx.log.info('Rejected skill versions deleted', { event: 'skills.retention', deleted })
      },
    })
  }
}
