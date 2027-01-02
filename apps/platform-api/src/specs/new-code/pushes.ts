/**
 * RPO-8: a push to the default branch of a connected repository looks for new code that no document covers (`look.ts`).
 *
 * - **The push.** `registerNewCodePushes` subscribes to PLT-05's Git event bus (worker role, main.ts) for the pushes of
 *   every host, the ones the link checks take (`design-docs/push-rechecks.ts`): to the default branch, not a deletion, a
 *   tag or another branch. For each project the repository is connected to it queues one `specs.new_code.look` job, keyed
 *   `specs-new-code:<projectId>:<connection>:<commit>:<delivery>`, so a push told twice is looked at once, and a
 *   forced push back to an earlier commit is looked at again.
 * - **The look** runs at once. When the host limits calls or does not answer, or the list of files of a GitLab
 *   repository is still being read, it runs again later; a host that refuses is asked again at the next push. Nothing
 *   is lost by either: the next look starts where the last one that worked ended.
 * - **Turned off.** While `specs.new_code` or `specs.repo_sync` is off for the organisation nothing is queued, and a
 *   queued look does nothing.
 *
 * Logs: `specs.new_code.requested` for each job queued, `specs.new_code.unread` for a look that is not tried again.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { repositoryOf } from '../../code-index/store.ts'
import { RetryJobAt, type JobRegistry } from '../../jobs/registry.ts'
import type { GitEvent, GitEventBus } from '../../modules/git/event-bus.ts'
import { defaultBranchCommit, PUSH_EVENTS, pushKey, pushOf } from '../../modules/git/push.ts'
import type { Logger } from '../../observability/logger.ts'
import { isStillOpen, readOnlyRow } from '../authz.ts'
import type { CoverageEnv } from '../design-docs/coverage.ts'
import { failureOf } from '../design-docs/link-check.ts'
import { TreeReadingError } from '../design-docs/tree-store.ts'
import { lookForNewCode, type LookInput } from './look.ts'

export const NEW_CODE_SUBSCRIBER = 'specs.new_code.pushes'
export const NEW_CODE_JOB = 'specs.new_code.look'
/** A rate limit and a list that is still being read count as attempts. */
export const NEW_CODE_MAX_ATTEMPTS = 12
/** How long a look waits for the first list of a large repository before it asks again. */
const READING_WAIT_MS = 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** `push` is `pushKey` (`modules/git/push.ts`). */
export const newCodeDedupeKey = (projectId: string, repositoryId: string, push: string) => `specs-new-code:${projectId}:${repositoryId}:${push}`

/** The payload of a look, or null when it is not one. */
export function lookPayloadOf(payload: Record<string, unknown>): Omit<LookInput, 'orgId'> | null {
  const { projectId, repositoryId, commit, before } = payload
  if (typeof projectId !== 'string' || !UUID.test(projectId)) return null
  if (typeof repositoryId !== 'string' || !UUID.test(repositoryId)) return null
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null
  if (before !== null && (typeof before !== 'string' || !COMMIT.test(before))) return null
  return { projectId, repositoryId, commit, before }
}

/** Both switches of the list: its own and the one of reading repositories. */
export type NewCodeEnabled = (orgId: string) => boolean

export interface NewCodePushOptions {
  bus: GitEventBus
  db: Db
  logger: Pick<Logger, 'info'>
  enabled: NewCodeEnabled
  /** The queue the jobs go to; `createJobQueue(db)` by default. */
  queue?: JobQueue
}

/** The connections to a Git repository (`repositories.id`) of the projects that can be changed. */
async function connectionsOf(tx: OrgTx, gitRepositoryId: string): Promise<Array<{ projectId: string; repositoryId: string }>> {
  return tx.named('specs.new_code.connections')<{ projectId: string; repositoryId: string }>`
    select c.project_id as "projectId", c.id as "repositoryId"
    from spec_project_repositories c join spec_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and p.archived_at is null and not ${readOnlyRow(tx)}
    order by c.project_id, c.id`
}

/** Queues the looks of one push; returns the projects it queued one for. */
export async function newCodeLooksForPush(o: NewCodePushOptions, e: GitEvent): Promise<string[]> {
  const push = pushOf(e)
  if (!push || push.branch === null || !e.repositoryId || !o.enabled(e.orgId)) return []
  const queue = o.queue ?? createJobQueue(o.db)
  const gitRepositoryId = e.repositoryId
  return o.db.withOrg(
    e.orgId,
    async (tx) => {
      const repo = await repositoryOf(tx, gitRepositoryId)
      const commit = repo ? defaultBranchCommit(push, repo.defaultBranch) : null
      if (!commit) return []
      const out: string[] = []
      for (const c of await connectionsOf(tx, gitRepositoryId)) {
        const dedupeKey = newCodeDedupeKey(c.projectId, c.repositoryId, pushKey(commit, e.deliveryId))
        // told twice: queued then, and not logged again
        const known = await tx.named('specs.new_code.known')`select 1 from jobs where dedupe_key = ${dedupeKey}`
        if (known.length > 0) continue
        await queue.enqueue({ kind: NEW_CODE_JOB, orgId: e.orgId, payload: { ...c, commit, before: push.before }, dedupeKey, maxAttempts: NEW_CODE_MAX_ATTEMPTS }, tx)
        out.push(c.projectId)
        o.logger.info('A push to the default branch is looked at for new code', {
          event: 'specs.new_code.requested',
          org_id: e.orgId,
          project_id: c.projectId,
          repository_id: c.repositoryId,
          commit: commit.slice(0, 12),
          delivery_id: e.deliveryId,
        })
      }
      return out
    },
    { name: 'specs.new_code.pushes' },
  )
}

export interface NewCodeJobDeps {
  enabled: NewCodeEnabled
  env: () => CoverageEnv
}

/** One run of the job; throws when another try may work. */
export async function runNewCodeLook(deps: NewCodeJobDeps, input: LookInput): Promise<void> {
  if (!deps.enabled(input.orgId)) return
  const env = deps.env()
  if (!(await isStillOpen(env.db, input.orgId, input.projectId))) return
  try {
    await lookForNewCode(env, input)
  } catch (err) {
    if (err instanceof TreeReadingError) throw new RetryJobAt(new Date(err.resumeAt ?? env.now() + READING_WAIT_MS), 'The list of files is still being read')
    const f = failureOf(err, env.now())
    if (f.retry instanceof Date) throw new RetryJobAt(f.retry, 'The Git host limits calls')
    if (f.retry === 'backoff') throw err
    env.logger.warn('New code of a repository could not be looked for', { event: 'specs.new_code.unread', org_id: input.orgId, project_id: input.projectId, repository_id: input.repositoryId, error: f.error, status: f.githubStatus })
  }
}

export function registerNewCodeJobs(registry: JobRegistry, deps: NewCodeJobDeps): void {
  if (registry.has(NEW_CODE_JOB)) return
  registry.register(NEW_CODE_JOB, {
    samplePayload: { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002', commit: 'a'.repeat(40), before: null },
    maxAttempts: NEW_CODE_MAX_ATTEMPTS,
    async handler(payload, ctx) {
      const p = lookPayloadOf(payload)
      if (!ctx.orgId || !p) return
      const env = deps.env
      await runNewCodeLook({ enabled: deps.enabled, env: () => ({ ...env(), db: ctx.db, now: () => ctx.now().getTime() }) }, { orgId: ctx.orgId, ...p })
    },
  })
}

const registered = new WeakMap<GitEventBus, () => void>()

/** Subscribes the looks to the bus (worker role); registering again on the same bus replaces the subscription. */
export function registerNewCodePushes(o: NewCodePushOptions): () => void {
  registered.get(o.bus)?.()
  const off = o.bus.subscribe(NEW_CODE_SUBSCRIBER, { events: PUSH_EVENTS }, async (e) => {
    await newCodeLooksForPush(o, e)
  })
  const remove = () => {
    if (registered.get(o.bus) !== remove) return
    registered.delete(o.bus)
    off()
  }
  registered.set(o.bus, remove)
  return remove
}
