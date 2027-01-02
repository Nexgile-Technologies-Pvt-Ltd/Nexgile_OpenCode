/**
 * BRN-3 step 2: a push to the default branch of a connected repository re-checks the code links of every document
 * that points into it, not only a document whose links changed (SPC-09's checks, link-check.ts and jobs.ts).
 *
 * - **The push.** `registerLinkRecheckPushes` subscribes to PLT-05's Git event bus (worker role, main.ts) for the
 *   pushes of every host (RPO-2.2, `modules/git/push.ts`), the same ones as SAG-07's code index: to the default branch the
 *   push names, else `repositories.default_branch`; not a deletion, a tag or another branch. For each project the
 *   repository is connected to, it queues one `specs.links.recheck` job with `{ projectId, repositoryId, commit }` (the
 *   project's connection, not the Git repository) and the dedupe key
 *   `specs-links-recheck:<projectId>:<repositoryId>:<commit>:<delivery>`, so a redelivered webhook or a retried webhook
 *   job adds nothing, and a branch that a forced push takes back to a commit it had before is checked again.
 * - **The recheck.** The job queues SPC-09's `specs.links.check` for each live document of the project (not deleted,
 *   not of a deleted spec) with a code link into that connection (RPO-1: one that names the repository, or any other
 *   link of a document whose own repository it is, as the check itself reads it), to run now, keyed
 *   `specs-links:<documentId>:p:<job>`. Each document's check then retries on its own, and the links route's
 *   `nextCheckAt` shows the queued check, so an open page reads the statuses again once it has run.
 * - **Without such a document** nothing else reads the repository's list of files after the push, so the job has its CODEOWNERS
 *   file read (`code-owners/pushes.ts`), unless the push says all files it changed and that one is not among them.
 * - **A document that describes a release** (RPO-10, document-release.ts) is not checked after a push to the default
 *   branch: its links are read where the release is. A push to the branch or tag that its release names checks it again, and
 *   so does the deletion of that branch or tag, while `specs.code_releases` is on.
 * - **Turned off.** While `specs.repo_sync` is off for the organisation, a push queues nothing (logged
 *   `specs.links.recheck_skipped`) and a recheck queued before it was turned off queues no checks.
 *
 * Logs: `specs.links.recheck_requested` per job queued and `specs.links.recheck_queued` per job run (ids, a short commit
 * and counts; never a branch or a path).
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { repositoryOf } from '../../code-index/store.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import type { Logger } from '../../observability/logger.ts'
import { isStillOpen, ofClosedProject } from '../authz.ts'
import { keepsOwners, type OwnersAfterPush } from '../code-owners/pushes.ts'
import { checkDocumentsOfRef } from './document-release.ts'
import { LINK_CHECK_JOB, LINK_CHECK_MAX_ATTEMPTS } from './jobs.ts'
import { linkRepositorySql } from './link-repository.ts'

export const LINK_PUSH_SUBSCRIBER = 'specs.links.pushes'
export const LINK_RECHECK_JOB = 'specs.links.recheck'
/** The recheck only reads the database and queues checks: a few tries are enough. */
export const LINK_RECHECK_MAX_ATTEMPTS = 5

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** `push` is `pushKey` (`modules/git/push.ts`). */
export const recheckDedupeKey = (projectId: string, repositoryId: string, push: string) => `specs-links-recheck:${projectId}:${repositoryId}:${push}`
/** `jobId` is the recheck's, which is the same when it is tried again. */
export const pushCheckDedupeKey = (documentId: string, jobId: string) => `specs-links:${documentId}:p:${jobId}`

export interface RecheckPayload {
  projectId: string
  /** The project's connection (`spec_project_repositories.id`). */
  repositoryId: string
  commit: string
  /** The push says that the file with the code owners did not change. */
  sameOwners?: boolean
}

/** The payload of a `specs.links.recheck` job, or null when it is not one. */
export function recheckPayloadOf(payload: Record<string, unknown>): RecheckPayload | null {
  const { projectId, repositoryId, commit } = payload
  if (typeof projectId !== 'string' || !UUID.test(projectId)) return null
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return null
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null
  return { projectId, repositoryId, commit, ...(payload.sameOwners === true ? { sameOwners: true } : {}) }
}

export interface LinkRecheckPushOptions {
  bus: GitEventBus
  db: Db
  logger: Pick<Logger, 'info'>
  /** OPS-16's `specs.repo_sync` for the organisation. */
  enabled: (orgId: string) => boolean
  /** `specs.code_releases` for the organisation (RPO-10); off when not given. */
  releases?: (orgId: string) => boolean
  now?: () => number
  /** The queue the jobs go to; `createJobQueue(db)` by default. */
  queue?: JobQueue
}

/** The connections to a Git repository (`repositories.id`) of the projects that can be changed. */
async function connectionsOf(tx: OrgTx, gitRepositoryId: string): Promise<Array<{ projectId: string; repositoryId: string }>> {
  return tx.named('specs.links.push_connections')<{ projectId: string; repositoryId: string }>`
    select c.project_id as "projectId", c.id as "repositoryId"
    from spec_project_repositories c
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and not ${ofClosedProject(tx, tx.fragment`c.org_id`, tx.fragment`c.project_id`)}
    order by c.project_id, c.id`
}

/** Queues the rechecks of one push; returns the projects it queued one for now (none on a redelivery). Idempotent. */
export async function linkRechecksForPush(o: LinkRecheckPushOptions, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || !e.repositoryId) return []
  if (!o.enabled(e.orgId)) {
    // a tag checks nothing but the documents of a release: it is never logged as skipped
    if (push.branch !== null)
      o.logger.info('A push did not re-check code links: specs.repo_sync is off', { event: 'specs.links.recheck_skipped', org_id: e.orgId, repository_id: e.repositoryId, reason: 'disabled' })
    return []
  }
  const releases = o.releases?.(e.orgId) ?? false
  if (push.branch === null && !releases) return []
  const queue = o.queue ?? createJobQueue(o.db)
  const gitRepositoryId = e.repositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const ref = push.branch !== null ? { type: 'branch' as const, name: push.branch } : push.tag !== null ? { type: 'tag' as const, name: push.tag } : null
      if (ref && releases)
        await checkDocumentsOfRef(tx, { gitRepositoryId, ref, commit: push.after, at: new Date((o.now ?? Date.now)()), delivery: e.deliveryId })
      if (push.branch === null) return []
      const repo = await repositoryOf(tx, gitRepositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const out: string[] = []
      for (const c of await connectionsOf(tx, gitRepositoryId)) {
        const dedupeKey = recheckDedupeKey(c.projectId, c.repositoryId, pushKey(commit, e.deliveryId))
        // A redelivery: the recheck was queued then (and is not logged again)
        const known = await tx.named('specs.links.recheck_known')`select 1 from jobs where dedupe_key = ${dedupeKey}`
        if (known.length > 0) continue
        await queue.enqueue(
          { kind: LINK_RECHECK_JOB, orgId: e.orgId, payload: { projectId: c.projectId, repositoryId: c.repositoryId, commit, ...(keepsOwners(push) ? { sameOwners: true } : {}) }, dedupeKey, maxAttempts: LINK_RECHECK_MAX_ATTEMPTS },
          tx,
        )
        out.push(c.projectId)
        o.logger.info('A push to the default branch re-checks the code links of a project', {
          event: 'specs.links.recheck_requested',
          org_id: e.orgId,
          project_id: c.projectId,
          repository_id: c.repositoryId,
          commit: commit.slice(0, 12),
          delivery_id: e.deliveryId,
        })
      }
      return out
    },
    { name: 'specs.links.pushes' },
  )
}

/**
 * The live documents of the project with a code link into the connection `repositoryId` (link-repository.ts).
 * `ofReleases`: also those that describe a release, whose links are not into its default branch.
 */
export async function documentsLinkingInto(tx: OrgTx, projectId: string, repositoryId: string, opts: { ofReleases?: boolean } = {}): Promise<string[]> {
  const rows = await tx.named('specs.links.recheck_documents')<{ id: string }>`
    select d.id
    from spec_documents d
    left join specs s on s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (d.spec_id is null or s.deleted_at is null)
      and (${opts.ofReleases ?? false} or d.code_release_id is null)
      and exists (select 1 from spec_document_links l where l.org_id = d.org_id and l.document_id = d.id and l.kind = 'code' and l.target_path is not null
                    and ${linkRepositorySql(tx)} = ${repositoryId}::uuid)
    order by d.id`
  return rows.map((r) => r.id)
}

/**
 * RPO-2.1: queues a check of each document with a code link into the connection, once the repository's list of files at
 * `commit` is complete or cannot be read (tree-store.ts). Once for each commit and outcome.
 */
export async function queueChecksOfTree(db: Db, tx: OrgTx, o: { projectId: string; repositoryId: string; commit: string; now: Date; after: 'read' | 'failed' }): Promise<number> {
  const queue = createJobQueue(db)
  const ids = await documentsLinkingInto(tx, o.projectId, o.repositoryId)
  for (const documentId of ids) {
    await queue.enqueue({ kind: LINK_CHECK_JOB, payload: { documentId }, dedupeKey: `specs-links:${documentId}:t:${o.after}:${o.repositoryId}:${o.commit}`, runAt: o.now, maxAttempts: LINK_CHECK_MAX_ATTEMPTS }, tx)
  }
  return ids.length
}

/** Runs one recheck: queues a check of each document (see the file comment); returns how many it queued. */
export async function runLinkRecheck(db: Db, orgId: string, p: RecheckPayload, now: Date, logger: Pick<Logger, 'info'>, jobId: string): Promise<number> {
  const queue = createJobQueue(db)
  const documents = await db.withOrg(
    orgId,
    async (tx) => {
      const ids = await documentsLinkingInto(tx, p.projectId, p.repositoryId)
      for (const documentId of ids) {
        await queue.enqueue({ kind: LINK_CHECK_JOB, payload: { documentId }, dedupeKey: pushCheckDedupeKey(documentId, jobId), runAt: now, maxAttempts: LINK_CHECK_MAX_ATTEMPTS }, tx)
      }
      return ids.length
    },
    { name: 'specs.links.recheck' },
  )
  logger.info('A push queued checks of the code links of a project', {
    event: 'specs.links.recheck_queued',
    org_id: orgId,
    project_id: p.projectId,
    repository_id: p.repositoryId,
    commit: p.commit.slice(0, 12),
    documents: documents,
  })
  return documents
}

export interface LinkRecheckJobDeps {
  /** The `specs.repo_sync` kill switch for an organisation. */
  enabled: (orgId: string) => boolean
  /** Reads the code owners of a repository that no document links code of (`readOwnersAfterPush`). None in tests of the checks alone. */
  owners?: (orgId: string, p: OwnersAfterPush) => Promise<void>
}

export function registerLinkRecheckJobs(registry: JobRegistry, deps: LinkRecheckJobDeps): void {
  if (registry.has(LINK_RECHECK_JOB)) return
  registry.register(LINK_RECHECK_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002', commit: 'a'.repeat(40) },
    maxAttempts: LINK_RECHECK_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const orgId = ctx.orgId
      const p = recheckPayloadOf(payload)
      if (!orgId || !p || !deps.enabled(orgId) || !(await isStillOpen(ctx.db, orgId, p.projectId))) return
      const documents = await runLinkRecheck(ctx.db, orgId, p, ctx.now(), ctx.log, ctx.jobId)
      if (documents === 0) await deps.owners?.(orgId, p)
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/**
 * Subscribes the rechecks to the bus (worker role). Registering again on the same bus replaces the earlier
 * subscription (a test that starts platform-api twice in one process). Returns the function that removes it.
 */
export function registerLinkRecheckPushes(o: LinkRecheckPushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(LINK_PUSH_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await linkRechecksForPush(o, e)
  })
  let removed = false
  const remove = () => {
    if (removed) return
    removed = true
    off()
    if (registered.get(o.bus) === remove) registered.delete(o.bus)
  }
  registered.set(o.bus, remove)
  return remove
}
