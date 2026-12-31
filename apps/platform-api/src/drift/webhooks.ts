/**
 * The drift checks' subscriber of PLT-05's Git event bus (SAG-06 step 3, worker role, where the `github.webhook` job
 * runs): `pull_request` `opened`, `synchronize`, `reopened` and `ready_for_review`, `check_run` `rerequested` of
 * our check ("Nexgile drift check"), and SYNC-6's `issue_comment` `created` whose first line is `/nexgile drift`
 * (`drift.command`, `command.ts`, which checks the commenter may write). SYNC-6 adds PLT-06's GitLab `Merge Request
 * Hook`: `open`, `reopen`, and `update` with new commits (`oldrev`) or marked ready (`changes.draft` to false). It only
 * enqueues `drift.pull_request` (ids, the head commit and whether the repository is private), so the delivery's job
 * ends at once; everything else is that job's work. RPO-3.3 and RPO-4 add the events of an open pull request of Azure DevOps
 * and Bitbucket. An update does not say what changed (a vote is one too), so a head that has its check already is left
 * alone here; the job skips drafts, whose head has no check, so the event that takes the draft mark off starts one. A second run of the same delivery enqueues nothing (the job's
 * `dedupeKey` holds the delivery id).
 */
import type { Db } from '@nexgile/db'
import type { GitEvent, GitEventBus } from '../modules/git/event-bus.ts'
import { HOST_PULL_REQUEST_EVENTS, hostPullRequestOf, saysPullRequests } from '../modules/git/host-pull-requests.ts'
import type { DriftEnv } from './env.ts'
import { driftCommandOf, enqueueCommandJob } from './command.ts'
import { CHECK_NAME } from './github-writes.ts'
import { enqueuePullRequestJob, type PullRequestJobPayload } from './pull-request-job.ts'

export const DRIFT_SUBSCRIBER = 'sag-06.drift'
export const DRIFT_EVENTS = ['pull_request', 'check_run', 'issue_comment'] as const
/** SYNC-6: PLT-06's GitLab event of merge requests. */
export const DRIFT_GITLAB_EVENTS = ['Merge Request Hook'] as const
export const DRIFT_MERGE_REQUEST_ACTIONS: ReadonlySet<string> = new Set(['open', 'reopen', 'update'])
/** GitLab's `visibility_level` of a public project. */
const GITLAB_PUBLIC = 20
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
  /** PRQ-1: another check of ours. */
  checkName: string = CHECK_NAME,
): Promise<Array<{ prNumber: number; headSha: string; trigger: PullRequestJobPayload['trigger'] }>> {
  const p = (e.payload ?? {}) as Record<string, any>
  if (e.event === 'pull_request') {
    if (!e.action || !DRIFT_PULL_REQUEST_ACTIONS.has(e.action)) return []
    const number = prNumber(p.pull_request?.number) ?? prNumber(p.number)
    const head = sha(p.pull_request?.head?.sha)
    return number && head ? [{ prNumber: number, headSha: head, trigger: 'webhook' }] : []
  }
  if (e.event === 'check_run') {
    if (e.action !== 'rerequested' || p.check_run?.name !== checkName) return []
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

/**
 * SYNC-6: the merge request head a GitLab `Merge Request Hook` asks to check (null for other actions and shapes):
 * `open`, `reopen`, and `update` that brought new commits (`oldrev`) or took the draft mark off. `private` is false
 * only when the project says it is public (`visibility_level` 20); a delivery that does not say leaves it to the
 * repository's stored visibility (`drift.pull_request`).
 */
export function mergeRequestHeadOf(e: Pick<GitEvent, 'event' | 'action' | 'payload'>): { prNumber: number; headSha: string; private: boolean } | null {
  if (e.event !== 'Merge Request Hook' || !e.action || !DRIFT_MERGE_REQUEST_ACTIONS.has(e.action)) return null
  const p = (e.payload ?? {}) as Record<string, any>
  const a = p.object_attributes ?? {}
  if (e.action === 'update') {
    const commits = sha(a.oldrev) !== null
    const draft = p.changes?.draft ?? p.changes?.work_in_progress
    const ready = draft?.previous === true && draft?.current === false
    if (!commits && !ready) return null
  }
  const number = prNumber(a.iid)
  const head = sha(a.last_commit?.id)
  if (!number || !head) return null
  const level = p.project?.visibility_level
  return { prNumber: number, headSha: head, private: level !== GITLAB_PUBLIC }
}

/** `repository.private` of the delivery; false when it does not say (GitHub then shows the least). */
export const repositoryPrivateOf = (payload: unknown): boolean => (payload as { repository?: { private?: unknown } } | null)?.repository?.private === true

/** The subscriber's work for one delivery (exported for tests): how many jobs it enqueued. */
export async function handleDriftDelivery(env: Pick<DriftEnv, 'db' | 'queue' | 'logger'>, e: GitEvent): Promise<number> {
  if (!e.repositoryId) return 0
  const repositoryId = e.repositoryId
  if (e.provider === 'gitlab') {
    const mr = mergeRequestHeadOf(e)
    if (!mr) return 0
    await enqueuePullRequestJob(env, e.orgId, { repositoryId, prNumber: mr.prNumber, headSha: mr.headSha, deliveryId: e.deliveryId, trigger: 'webhook', repositoryPrivate: mr.private })
    return 1
  }
  if (saysPullRequests(e.provider)) {
    const pr = hostPullRequestOf(e)
    if (!pr || pr.state !== 'open' || !pr.headSha || (await isChecked(env.db, e.orgId, repositoryId, pr.number, pr.headSha))) return 0
    // whether it is public is not in the event: the stored repository says it
    await enqueuePullRequestJob(env, e.orgId, { repositoryId, prNumber: pr.number, headSha: pr.headSha, deliveryId: e.deliveryId, trigger: 'webhook', repositoryPrivate: true })
    return 1
  }
  if (e.provider !== 'github') return 0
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

/** Whether this head of the pull request has a drift check, in whatever state. */
async function isChecked(db: Db, orgId: string, repositoryId: string, prNumber: number, headSha: string): Promise<boolean> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('drift.head_checked')`select 1 from drift_checks where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = ${prNumber} and head_sha = ${headSha} limit 1`,
    { name: 'drift.head_checked' },
  )
  return rows.length > 0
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
  // GitHub's events, GitLab's, Azure DevOps' and Bitbucket's (`handleDriftDelivery` tells them apart by provider)
  return bus.subscribe(DRIFT_SUBSCRIBER, { events: [...DRIFT_EVENTS, ...DRIFT_GITLAB_EVENTS, ...HOST_PULL_REQUEST_EVENTS] }, async (e) => {
    await handleDriftDelivery(env(), e)
  })
}
