/**
 * The drift checks' subscriber of PLT-05's Git event bus (SAG-06 step 3, worker role, where the `github.webhook` job
 * runs): `pull_request` `opened`, `synchronize`, `reopened` and `ready_for_review`, `check_run` `rerequested` of
 * our check ("Nexgile drift check"), and SYNC-6's `issue_comment` `created` whose first line is `/nexgile drift`
 * (`drift.command`, `command.ts`, which checks the commenter may write). It only enqueues `drift.pull_request` (ids, the head commit and whether the
 * repository is private), so the delivery's job ends at once; everything else is that job's work. A second run of
 * the same delivery enqueues nothing (the job's `dedupeKey` holds the delivery id).
 */
import type { Db } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import type { DriftEnv } from './env.ts'
import { driftCommandOf, enqueueCommandJob } from './command.ts'
import { CHECK_NAME } from './github-writes.ts'
import { enqueuePullRequestJob, type PullRequestJobPayload } from './pull-request-job.ts'

export const DRIFT_SUBSCRIBER = 'sag-06.drift'
export const DRIFT_EVENTS = ['pull_request', 'check_run', 'issue_comment'] as const
export const DRIFT_PULL_REQUEST_ACTIONS: ReadonlySet<string> = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review'])

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const prNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null)
const sha = (v: unknown): string | null => (typeof v === 'string' && SHA.test(v.toLowerCase()) ? v.toLowerCase() : null)

/**
 * The pull request head commits a delivery asks to check (none for other events and actions). A `check_run` names
 * its pull requests (only those of this repository: a fork's check names the base repository's pull request too);
 * when it names none (GitHub leaves fork pull requests out), its `external_id` is our row's id and `rowOf` finds it.
 */
export async function pullRequestHeadsOf(
  e: Pick<GitEvent, 'event' | 'action' | 'payload'>,
  rowOf: (driftCheckId: string) => Promise<{ prNumber: number; headSha: string } | null> = async () => null,
): Promise<Array<{ prNumber: number; headSha: string; trigger: PullRequestJobPayload['trigger'] }>> {
  const p = (e.payload ?? {}) as Record<string, any>
  if (e.event === 'pull_request') {
    if (!e.action || !DRIFT_PULL_REQUEST_ACTIONS.has(e.action)) return []
    const number = prNumber(p.pull_request?.number) ?? prNumber(p.number)
    const head = sha(p.pull_request?.head?.sha)
    return number && head ? [{ prNumber: number, headSha: head, trigger: 'webhook' }] : []
  }
  if (e.event === 'check_run') {
    if (e.action !== 'rerequested' || p.check_run?.name !== CHECK_NAME) return []
    const head = sha(p.check_run?.head_sha)
    if (!head) return []
    const repoId = p.repository?.id
    const prs: Array<{ number?: unknown; base?: { repo?: { id?: unknown } } }> = Array.isArray(p.check_run?.pull_requests) ? p.check_run.pull_requests : []
    const own = prs.filter((pr) => repoId === undefined || pr.base?.repo?.id === undefined || pr.base.repo.id === repoId)
    const numbers = [...new Set(own.map((pr) => prNumber(pr.number)).filter((n): n is number => n !== null))]
    if (numbers.length > 0) return numbers.map((n) => ({ prNumber: n, headSha: head, trigger: 'rerequested' as const }))
    const externalId = p.check_run?.external_id
    if (typeof externalId === 'string' && UUID.test(externalId)) {
      const row = await rowOf(externalId)
      if (row && row.headSha === head) return [{ prNumber: row.prNumber, headSha: head, trigger: 'rerequested' }]
    }
    return []
  }
  return []
}

/** `repository.private` of the delivery; false when it does not say (GitHub then shows the least). */
export const repositoryPrivateOf = (payload: unknown): boolean => (payload as { repository?: { private?: unknown } } | null)?.repository?.private === true

/** The subscriber's work for one delivery (exported for tests): how many jobs it enqueued. */
export async function handleDriftDelivery(env: Pick<DriftEnv, 'db' | 'queue' | 'logger'>, e: GitEvent): Promise<number> {
  if (e.provider !== 'github' || !e.repositoryId) return 0
  const repositoryId = e.repositoryId
  // SYNC-6: `/nexgile drift` on a pull request (its job checks who wrote it)
  const command = driftCommandOf(e)
  if (command) {
    await enqueueCommandJob(env, e.orgId, { repositoryId, prNumber: command.prNumber, login: command.login, deliveryId: e.deliveryId, repositoryPrivate: repositoryPrivateOf(e.payload) })
    return 1
  }
  const heads = await pullRequestHeadsOf(e, (id) => rowOf(env.db, e.orgId, repositoryId, id))
  const repositoryPrivate = repositoryPrivateOf(e.payload)
  for (const h of heads) {
    await enqueuePullRequestJob(env, e.orgId, { repositoryId, prNumber: h.prNumber, headSha: h.headSha, deliveryId: e.deliveryId, trigger: h.trigger, repositoryPrivate })
  }
  return heads.length
}

async function rowOf(db: Db, orgId: string, repositoryId: string, id: string): Promise<{ prNumber: number; headSha: string } | null> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('drift.rerequested_row')<{ prNumber: number; headSha: string }>`
      select pr_number as "prNumber", head_sha as "headSha" from drift_checks where org_id = ${tx.orgId} and id = ${id} and repository_id = ${repositoryId}`,
    { name: 'drift.rerequested_row' },
  )
  return rows[0] ?? null
}

/** Subscribes to the bus (worker role). Returns the function that removes the subscription. */
export function subscribeDriftDeliveries(bus: GitEventBus, env: () => Pick<DriftEnv, 'db' | 'queue' | 'logger'>): () => void {
  return bus.subscribe(DRIFT_SUBSCRIBER, { provider: 'github', events: DRIFT_EVENTS }, async (e) => {
    await handleDriftDelivery(env(), e)
  })
}
