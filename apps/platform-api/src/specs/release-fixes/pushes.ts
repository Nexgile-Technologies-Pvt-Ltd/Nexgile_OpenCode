/**
 * RPO-14: what a push to a connected repository starts, beside the automations it starts (`automations/triggers`):
 *
 * - **To a release branch** that an automation of the project watches (`watched.ts`): one `specs.release_fixes.look` job,
 *   keyed `specs-release-fixes:<connection>:<commit>:<delivery>:<branch>`, so a push told twice is looked at once.
 * - **To the default branch**: one `specs.release_fixes.recheck` job for each project that has open fixes of the
 *   repository, keyed by the connection and the push. A fix that reaches the default branch while its release branch is
 *   looked at is found too: the look asks for another check when the default branch moved meanwhile.
 * - **A release branch that is deleted** is watched no more, until it is pushed again. Its open fixes stay: the default
 *   branch does not have them yet.
 *
 * **A project that was closed for a while** (#2546, `open-again.ts`) followed none of these pushes: each release branch it
 * knows is looked at once more, from the commit of its last look.
 *
 * The jobs run at once, those of two pushes to a branch in any order (`look.ts`). When the host limits calls or does not
 * answer they run again later; a host that refuses is asked again at the next push, which starts where the last look that
 * worked ended. While `specs.release_fixes` or `specs.repo_sync` is off for the organisation nothing is queued, and a
 * queued job does nothing.
 *
 * Logs: `specs.release_fixes.requested` for each job queued, `specs.release_fixes.unread` for one that is not tried again.
 */
import { createHash } from 'node:crypto'
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { automationsForPush } from '../../automations/triggers/store.ts'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import type { Logger } from '../../observability/logger.ts'
import { isStillOpen, readOnlyRow } from '../authz.ts'
import { failureOf } from '../design-docs/link-check.ts'
import type { ReleaseFixesEnv } from './events.ts'
import { hostOf, lookAtReleaseBranch, mainHead } from './look.ts'
import { askToTell } from './notices.ts'
import { recheckFixes } from './recheck.ts'
import { branchesOfProject, lookedBranch, openFixes, setBranchGone } from './store.ts'
import { anyWatches, releasesOfBranch, type ReleaseBranchSwitches } from './watched.ts'

export const RELEASE_FIXES_SUBSCRIBER = 'specs.release_fixes.pushes'
export const LOOK_JOB = 'specs.release_fixes.look'
export const RECHECK_JOB = 'specs.release_fixes.recheck'
/** A rate limit counts as an attempt. */
export const RELEASE_FIXES_ATTEMPTS = 12
/** From this attempt on a comparison that the host does not make is left out: GitHub answers 502 for one that is too large. */
export const LEAVE_OUT_FROM = 4

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

export interface ReleaseFixesPushOptions extends ReleaseBranchSwitches {
  bus: GitEventBus
  db: Db
  logger: Pick<Logger, 'info'>
  now: () => number
  /** `specs.repo_sync`: repositories are read at all. */
  reads(orgId: string): boolean
  /** The queue the jobs go to; `createJobQueue(db)` by default. */
  queue?: JobQueue
}

interface Connection {
  projectId: string
  repositoryId: string
}

/** The connections to a Git repository (`repositories.id`) of the projects that can be changed. */
async function connectionsOf(tx: OrgTx, gitRepositoryId: string): Promise<Connection[]> {
  return tx.named('specs.release_fixes.connections')<Connection>`
    select c.project_id as "projectId", c.id as "repositoryId"
    from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and p.archived_at is null and not ${readOnlyRow(tx)}
    order by c.project_id, c.id`
}

/** A branch's name in a job's key, which has room for 300 characters; two commits and the longest name are more. */
const inKey = (branch: string) => createHash('sha256').update(branch).digest('hex').slice(0, 16)
/** The longest name of a branch that is kept (`release_branches.branch`); the hosts allow no longer ones. */
const BRANCH_CHARS = 255

const recheckKey = (repositoryId: string, push: string) => `specs-release-fixes-recheck:${repositoryId}:${push}`

/** Queues what one push asks for; returns the projects it queued a job for. */
export async function releaseFixJobsForPush(o: ReleaseFixesPushOptions, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || push.branch.length > BRANCH_CHARS || !e.repositoryId || !o.watched(e.orgId) || !o.reads(e.orgId)) return []
  const queue = o.queue ?? createJobQueue(o.db)
  const gitRepositoryId = e.repositoryId
  const branch = push.branch
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const connections = await connectionsOf(tx, gitRepositoryId)
      if (connections.length === 0) return []
      const defaultBranch = push.defaultBranch ?? (await repositoryOf(tx, gitRepositoryId))?.defaultBranch ?? null
      const out: string[] = []
      const add = async (kind: string, c: Connection, payload: Record<string, unknown>, dedupeKey: string) => {
        // told twice: queued then, and not logged again
        const known = await tx.named('specs.release_fixes.known')`select 1 from jobs where dedupe_key = ${dedupeKey}`
        if (known.length > 0) return
        await queue.enqueue({ kind, orgId: e.orgId, payload: { ...c, ...payload }, dedupeKey, maxAttempts: RELEASE_FIXES_ATTEMPTS }, tx)
        out.push(c.projectId)
        o.logger.info('A push asks whether fixes of release branches are on the default branch', {
          event: 'specs.release_fixes.requested',
          org_id: e.orgId,
          project_id: c.projectId,
          repository_id: c.repositoryId,
          job: kind,
          commit: push.after?.slice(0, 12) ?? null,
          delivery_id: e.deliveryId,
        })
      }
      if (branch === defaultBranch) {
        if (push.after === null) return []
        for (const c of connections) if ((await openFixes(tx, c.repositoryId)).length > 0) await add(RECHECK_JOB, c, {}, recheckKey(c.repositoryId, pushKey(push.after, e.deliveryId)))
        return out
      }
      const automations = await automationsForPush(tx, gitRepositoryId)
      for (const c of connections) {
        const ofRelease = (await releasesOfBranch(tx, { projectId: c.projectId, gitRepositoryId, branch, on: o.releases(e.orgId) })).length > 0
        const watched = automations.some((a) => a.projectId === c.projectId && anyWatches(a.triggers, gitRepositoryId, { name: branch, defaultBranch, ofRelease }))
        if (push.change === 'deleted') {
          if (watched || (await lookedBranch(tx, c.repositoryId, branch))) await setBranchGone(tx, { ...c, branch }, new Date(o.now()))
        } else if (watched) {
          await add(LOOK_JOB, c, { branch, before: push.before, after: push.after, made: push.change === 'created' }, `specs-release-fixes:${c.repositoryId}:${pushKey(push.after ?? 'none', e.deliveryId)}:${inKey(branch)}`)
        }
      }
      return out
    },
    { name: 'specs.release_fixes.pushes' },
  )
}

/**
 * #2546: one look at each release branch that the project knows and still watches, for what was pushed there while it was closed (specs/open-again.ts). A branch that it never
 * looked at is left for its next push: nothing says what of it is new.
 */
export async function lookAgainAtBranches(db: Db, tx: OrgTx, projectId: string, at: Date): Promise<void> {
  const known = (await branchesOfProject(tx, projectId)).filter((b) => b.goneAt === null && b.head !== null)
  if (known.length === 0) return
  const queue = createJobQueue(db)
  const connections = await tx.named('specs.release_fixes.again')<Connection & { gitRepositoryId: string }>`
    select project_id as "projectId", id as "repositoryId", git_repository_id as "gitRepositoryId" from spec_project_repositories
    where org_id = ${tx.orgId} and project_id = ${projectId} order by id`
  for (const { gitRepositoryId, ...c } of connections) {
    const automations = (await automationsForPush(tx, gitRepositoryId)).filter((a) => a.projectId === projectId)
    const defaultBranch = (await repositoryOf(tx, gitRepositoryId))?.defaultBranch ?? null
    for (const { branch } of known.filter((b) => b.repositoryId === c.repositoryId)) {
      const ofRelease = (await releasesOfBranch(tx, { projectId, gitRepositoryId, branch, on: true })).length > 0
      if (!automations.some((a) => anyWatches(a.triggers, gitRepositoryId, { name: branch, defaultBranch, ofRelease }))) continue
      const payload = { ...c, branch, before: null, after: null, made: false }
      await queue.enqueue({ kind: LOOK_JOB, orgId: tx.orgId, payload, dedupeKey: `specs-release-fixes:${c.repositoryId}:again:${at.getTime()}:${inKey(branch)}`, maxAttempts: RELEASE_FIXES_ATTEMPTS }, tx)
    }
  }
}

export interface ReleaseFixesJobDeps {
  enabled: (orgId: string) => boolean
  env: () => ReleaseFixesEnv
}

type Payload = Connection & { branch: string | null; before: string | null; after: string | null; made: boolean }

/** The payload of either job, or null when it is not one. */
export function releaseFixPayloadOf(payload: Record<string, unknown>): Payload | null {
  const { projectId, repositoryId, branch = null, before = null, after = null, made = false } = payload
  if (typeof projectId !== 'string' || !UUID.test(projectId) || typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return null
  if (branch !== null && (typeof branch !== 'string' || branch.length === 0 || branch.length > BRANCH_CHARS)) return null
  if (before !== null && (typeof before !== 'string' || !COMMIT.test(before))) return null
  if (after !== null && (typeof after !== 'string' || !COMMIT.test(after))) return null
  if (typeof made !== 'boolean') return null
  return { projectId, repositoryId, branch, before, after, made }
}

/** A look at a release branch, and what follows from it: the notice of new fixes, and another check when the default branch moved meanwhile. */
async function look(env: ReleaseFixesEnv, orgId: string, p: Payload & { branch: string; leaveOut: boolean }): Promise<void> {
  const looked = await lookAtReleaseBranch(env, { orgId, ...p })
  if (looked.result !== 'looked') return
  const { db } = env
  const queue = createJobQueue(db)
  if (looked.found > 0) await db.withOrg(orgId, (tx) => askToTell(queue, tx, p.projectId, new Date(env.now())), { name: 'specs.release_fixes.ask_to_tell' })
  const h = await hostOf(env, { orgId, ...p })
  if (typeof h === 'string' || (await mainHead(h)) === looked.main) return
  const { projectId, repositoryId } = p
  await db.withOrg(
    orgId,
    (tx) => queue.enqueue({ kind: RECHECK_JOB, orgId, payload: { projectId, repositoryId }, dedupeKey: `${recheckKey(repositoryId, looked.main)}:${looked.head}`, maxAttempts: RELEASE_FIXES_ATTEMPTS }, tx),
    { name: 'specs.release_fixes.recheck_again' },
  )
}

/** One run of a job; throws when another try may work. */
export async function runReleaseFixJob(deps: ReleaseFixesJobDeps, orgId: string, kind: typeof LOOK_JOB | typeof RECHECK_JOB, p: Payload, attempt = 1): Promise<void> {
  if (!deps.enabled(orgId)) return
  const leaveOut = attempt >= LEAVE_OUT_FROM
  const env = deps.env()
  if (!(await isStillOpen(env.db, orgId, p.projectId))) return
  try {
    if (kind === RECHECK_JOB) await recheckFixes(env, { orgId, projectId: p.projectId, repositoryId: p.repositoryId, leaveOut })
    else if (p.branch !== null) await look(env, orgId, { ...p, branch: p.branch, leaveOut })
  } catch (err) {
    const f = failureOf(err, env.now())
    if (f.retry instanceof Date) throw new RetryJobAt(f.retry, 'The Git host limits calls')
    if (f.retry === 'backoff') throw err
    env.logger.warn('The fixes of a release branch could not be looked for', { event: 'specs.release_fixes.unread', org_id: orgId, project_id: p.projectId, repository_id: p.repositoryId, job: kind, error: f.error, status: f.githubStatus })
  }
}

export function registerReleaseFixJobs(registry: JobRegistry, deps: ReleaseFixesJobDeps): void {
  const ids = { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002' }
  for (const [kind, samplePayload] of [
    [LOOK_JOB, { ...ids, branch: 'release/5', before: null, after: null, made: true }],
    [RECHECK_JOB, ids],
  ] as const) {
    if (registry.has(kind)) continue
    registry.register(kind, {
      samplePayload,
      maxAttempts: RELEASE_FIXES_ATTEMPTS,
      async handler(payload, ctx) {
        const p = releaseFixPayloadOf(payload)
        if (!ctx.orgId || !p) return
        await runReleaseFixJob({ enabled: deps.enabled, env: () => ({ ...deps.env(), db: ctx.db, now: () => ctx.now().getTime() }) }, ctx.orgId, kind, p, ctx.attempt)
      },
    })
  }
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes to the bus (worker role); registering again on the same bus replaces the subscription. */
export function registerReleaseFixPushes(o: ReleaseFixesPushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(RELEASE_FIXES_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await releaseFixJobsForPush(o, e)
  })
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    registered.delete(o.bus)
    off()
  }
  registered.set(o.bus, remove)
  return remove
}
