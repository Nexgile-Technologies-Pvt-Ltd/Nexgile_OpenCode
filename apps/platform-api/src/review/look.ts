/**
 * How a review begins on GitLab, Azure DevOps and Bitbucket where no webhook tells of pull requests (PRQ-3): the webhooks of these hosts are set up by hand,
 * and a server inside a company's network may reach nobody outside.
 *
 * - `review.look_sweep` (every five minutes): the repositories whose review is on and of which the host told nothing for a day. As soon as it tells
 *   something, one more look closes the gap before it, and then the looks stop.
 * - `review.look`: one call for the open pull requests of a repository, compared with what the last look saw. A new one, new commits and a draft that is ready begin
 *   a review as their events would; one that is gone or a draft again ends it. The first look comes as soon as somebody switches the review on, and remembers
 *   what was open before: that is not reviewed, as with a webhook. Where people answered under our comments, a look also finds `/nexgile fix`.
 *
 * Whatever a look and a webhook both see adds nothing: there is one row for a pull request and commit (pull-request-job.ts).
 */
import { createJobQueue, type OrgTx } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import type { ReviewEnv } from './env.ts'
import { enqueueFixCommand, fixCommandOf } from './fix-command.ts'
import { fixMark, HostTrouble, type OpenPullRequest } from './host.ts'
import { hostOf, LOOKED_AT } from './hosts.ts'
import { pullRequestJobOf } from './pull-request-job.ts'
import { reviewRepository, type ReviewRepositoryRow } from './store.ts'

export const LOOK_SWEEP_JOB = 'review.look_sweep'
export const LOOK_JOB = 'review.look'
export const LOOK_EVERY_SECONDS = 300
/** A host that told of no pull request for so long is looked at: its webhook may be gone, or the repository is quiet. */
export const HEARD_HOURS = 24
/** After so long without a look and without a word of the host nobody knows what is new: the next look only remembers. */
const GAP_HOURS = 48
/** The newest open pull requests of a repository. */
const OPEN_MAX = 300
/** Pull requests of a repository whose conversations one look reads. */
const TALKS_MAX = 20
const HOUR_MS = 3_600_000
/** `heard_at` is written at most so often. */
const HEARD_EXACT_MS = 10 * 60_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What a look saw of a pull request: its newest commit (the beginning of it, where the host gives no more; '' when it gave none yet), whether it is a draft, its last change. */
type Seen = [head: string, isDraft: 0 | 1, changedAt: string | null]
type OpenSeen = Record<string, Seen>

/** The first look at a repository, in the transaction that switches its review on: what is opened from then on is new. */
export const enqueueFirstLook = (db: ReviewEnv['db'], tx: OrgTx, orgId: string, repositoryId: string, version: number): Promise<unknown> =>
  createJobQueue(db).enqueue({ kind: LOOK_JOB, orgId, payload: { repositoryId }, dedupeKey: `review-look:${repositoryId}:on-${version}`, maxAttempts: 1 }, tx)

export interface HostStart {
  heardAt: Date | null
  heardSince: Date | null
  lookedAt: Date | null
}

/** Whether the host's own word is what begins the reviews now. */
export const isHeard = (s: Pick<HostStart, 'heardAt'>, now: number): boolean => s.heardAt !== null && s.heardAt.getTime() >= now - HEARD_HOURS * HOUR_MS

/** The host told of a pull request: from now on nobody needs to look, but once more for what was before it. */
export async function noteHeard(env: Pick<ReviewEnv, 'db' | 'now'>, orgId: string, repositoryId: string): Promise<void> {
  const [at, silent, exact] = [0, HEARD_HOURS * HOUR_MS, HEARD_EXACT_MS].map((ms) => new Date(env.now() - ms)) as [Date, Date, Date]
  await env.db.withOrg(
    orgId,
    (tx) => tx.named('review.heard')`
      update review_repositories set heard_at = ${at}, heard_since = case when heard_at >= ${silent} then heard_since else ${at} end
      where org_id = ${tx.orgId} and repository_id = ${repositoryId} and is_on and (heard_at is null or heard_at < ${exact})`,
    { name: 'review.heard' },
  )
}

/** Queues a look at every repository that needs one. Returns how many. */
export async function lookSweep(env: Pick<ReviewEnv, 'db' | 'now' | 'enabled'>): Promise<number> {
  const now = env.now()
  const rows = await env.db.system(
    'review.look_sweep',
    (tx) => tx.named('review.look_list')<{ orgId: string; repositoryId: string }>`
      select s.org_id as "orgId", s.repository_id as "repositoryId"
      from review_repositories s
      join repositories r on r.org_id = s.org_id and r.id = s.repository_id
      join git_installations i on i.org_id = r.org_id and i.id = r.installation_id
      join git_token_credentials t on t.org_id = r.org_id and t.installation_id = r.installation_id
      where s.is_on and r.provider = any(${[...LOOKED_AT]}::text[]) and r.removed_at is null and i.removed_at is null and t.state = 'valid'
        and (s.heard_at is null or s.heard_at < ${new Date(now - HEARD_HOURS * HOUR_MS)} or s.looked_at is null or s.looked_at < s.heard_since)
      order by 1, 2`,
    { name: 'review.look_sweep' },
  )
  const queue = createJobQueue(env.db)
  const window = Math.floor(now / (LOOK_EVERY_SECONDS * 1000))
  let looks = 0
  for (const { orgId, repositoryId } of rows) {
    if (!env.enabled(orgId)) continue
    // one at a time for a repository: a look that waits for the host's patience is not joined by the next
    await env.db.withOrg(orgId, (tx) => queue.enqueue({ kind: LOOK_JOB, orgId, payload: { repositoryId }, dedupeKey: `review-look:${repositoryId}:${window}`, maxAttempts: 1 }, tx), { name: 'review.look_enqueue' })
    looks += 1
  }
  return looks
}

export type LookOutcome = 'off' | 'heard' | 'lost' | 'later' | { open: number; begun: number; over: number; asked: number }

interface Known {
  repository: ReviewRepositoryRow
  /** `changedAt`: when somebody last changed its settings; before the first look that is when the review was switched on, or shortly after. */
  start: HostStart & { changedAt: Date }
  seen: OpenSeen | null
}

async function known(tx: OrgTx, repositoryId: string): Promise<Known | null> {
  const repository = await reviewRepository(tx, repositoryId)
  const rows = await tx.named('review.look_state')<Known['start'] & { seen: OpenSeen | null }>`
    select heard_at as "heardAt", heard_since as "heardSince", looked_at as "lookedAt", changed_at as "changedAt", open_seen as seen from review_repositories where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return repository && rows[0] ? { repository, start: rows[0], seen: rows[0].seen } : null
}

/** What is new since the last look, as the events of the host would have said it. */
export function newsOf(seen: Readonly<OpenSeen>, open: readonly OpenPullRequest[], isCut: boolean, drafts: boolean): { begin: OpenPullRequest[]; drafts: number[]; gone: number[] } {
  const begin: OpenPullRequest[] = []
  const again: number[] = []
  for (const pr of open) {
    const [head, wasDraft] = seen[pr.number] ?? [null, 0]
    // the commit of one of the first look, which the host did not know then
    const isNew = head === null || (head !== '' && pr.head !== null && head !== pr.head)
    if (pr.isDraft && !drafts) {
      if (head !== null && !wasDraft) again.push(pr.number)
    } else if (isNew ? pr.head !== null : wasDraft && !pr.isDraft && !drafts) begin.push(pr)
  }
  const there = new Set(open.map((pr) => String(pr.number)))
  return { begin, drafts: again, gone: isCut ? [] : Object.keys(seen).filter((n) => !there.has(n)).map(Number) }
}

const seenNow = (open: readonly OpenPullRequest[]): OpenSeen => Object.fromEntries(open.map((pr) => [pr.number, [pr.head ?? '', pr.isDraft ? 1 : 0, pr.changedAt]]))

/** The first look came late, since the host was away: what was opened after the review was switched on is new all the same. */
const openBefore = (open: readonly OpenPullRequest[], switchedOn: Date): OpenSeen => seenNow(open.filter((pr) => !(pr.openedAt !== null && Date.parse(pr.openedAt) >= switchedOn.getTime())))

export async function look(env: ReviewEnv, orgId: string, repositoryId: string): Promise<LookOutcome> {
  if (!env.enabled(orgId)) return 'off'
  const before = await env.db.withOrg(orgId, (tx) => known(tx, repositoryId), { name: 'review.look_state' })
  if (!before?.repository.isOn || before.repository.isRemoved || !LOOKED_AT.includes(before.repository.provider)) return 'off'
  const now = env.now()
  const { repository, start } = before
  if (isHeard(start, now) && start.lookedAt !== null && start.heardSince !== null && start.lookedAt >= start.heardSince) return 'heard'
  const host = hostOf(env, orgId, repository)
  if (!host?.openPullRequests) return 'off'
  let listed: Awaited<ReturnType<typeof host.openPullRequests>>
  try {
    listed = await host.openPullRequests(OPEN_MAX)
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    env.logger.info('The open pull requests of a repository could not be looked at', { event: 'review.look_failed', org_id: orgId, repository_id: repositoryId, kind: err.kind, status: err.status })
    return err.kind === 'lost' ? 'lost' : 'later'
  }
  const { items, more } = listed
  const done = await env.db.withOrg(
    orgId,
    async (tx) => {
      await tx.named('review.look_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.look:${repositoryId}`}, 0))`
      const state = await known(tx, repositoryId)
      if (!state?.repository.isOn) return null
      const last = Math.max(state.start.lookedAt?.getTime() ?? 0, state.start.heardAt?.getTime() ?? 0)
      // nobody watched for long: what is there now was there before
      const seen = state.seen !== null && last >= now - GAP_HOURS * HOUR_MS ? state.seen : null
      const there = seen ?? (state.start.lookedAt === null ? openBefore(items, state.start.changedAt) : seenNow(items))
      const news = newsOf(there, items, more, state.repository.drafts)
      const reviewed = await headsOf(tx, repositoryId, news.begin.map((pr) => pr.number))
      const queue = createJobQueue(env.db)
      let begun = 0
      for (const pr of news.begin) {
        const head = pr.head!
        if (reviewed.some((r) => r.prNumber === pr.number && r.headSha.startsWith(head) && r.isDone)) continue
        await queue.enqueue(pullRequestJobOf(orgId, { repositoryId, prNumber: pr.number, headSha: head.length >= 40 ? head : null, deliveryId: `look:${head}:${pr.isDraft ? 'draft' : 'ready'}:${now}`, trigger: 'host', requestedBy: null }), tx)
        begun += 1
      }
      for (const [over, numbers] of [['draft', news.drafts], ['closed', news.gone]] as const) {
        for (const prNumber of numbers) await queue.enqueue(pullRequestJobOf(orgId, { repositoryId, prNumber, headSha: null, deliveryId: `look:${now}`, trigger: 'host', requestedBy: null, over }), tx)
      }
      const next: OpenSeen = {}
      for (const pr of items) {
        // one whose commit the host does not know yet comes again as a new one, unless it was there before anybody looked
        if (pr.head !== null || there[pr.number]) next[pr.number] = [pr.head ?? there[pr.number]?.[0] ?? '', pr.isDraft ? 1 : 0, pr.changedAt]
      }
      await tx.named('review.looked')`update review_repositories set looked_at = ${new Date(now)}, open_seen = ${next}::jsonb where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
      return { begun, over: news.drafts.length + news.gone.length, seen: state.seen, withComments: await withComments(tx, repositoryId, items.map((pr) => pr.number)) }
    },
    { name: 'review.looked' },
  )
  if (!done) return 'off'

  // a person's answer changes the pull request; a host that does not say when it changed is asked each time
  const talked = items.filter((pr) => done.withComments.has(pr.number) && (pr.changedAt === null || done.seen?.[pr.number]?.[2] !== pr.changedAt)).slice(0, TALKS_MAX)
  let asked = 0
  try {
    for (const pr of talked) {
      for (const comment of await host.unanswered!(pr.number, fixMark)) {
        if (!fixCommandOf(comment.body)) continue
        await enqueueFixCommand(env, orgId, { repositoryId, prNumber: pr.number, commentId: comment.id })
        asked += 1
      }
    }
  } catch (err) {
    if (!(err instanceof HostTrouble)) throw err
    env.logger.info('The answers under the comments of a review could not be read', { event: 'review.look_answers_failed', org_id: orgId, repository_id: repositoryId, kind: err.kind, status: err.status })
  }
  const outcome = { open: items.length, begun: done.begun, over: done.over, asked }
  env.logger.info('The open pull requests of a repository without a webhook were looked at', { event: 'review.looked', org_id: orgId, repository_id: repositoryId, provider: repository.provider, ...outcome })
  return outcome
}

/** The commits of these pull requests that were reviewed, or are now. `isDone`: a host's word does not begin another review of it. */
export async function headsOf(tx: OrgTx, repositoryId: string, numbers: readonly number[]): Promise<Array<{ prNumber: number; headSha: string; isDone: boolean }>> {
  if (numbers.length === 0) return []
  return tx.named('review.heads')<{ prNumber: number; headSha: string; isDone: boolean }>`
    select pr_number as "prNumber", head_sha as "headSha", finished_at is not null and status <> 'canceled' as "isDone"
    from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = any(${[...numbers]}::int[])`
}

/** Whether the pull request stood at this commit already when a look first saw the repository, and is no draft that may be ready now. */
export async function seenBefore(tx: OrgTx, repositoryId: string, prNumber: number, headSha: string): Promise<boolean> {
  const [row] = await tx.named('review.seen')<{ seen: Seen | null }>`select open_seen -> ${String(prNumber)} as seen from review_repositories where org_id = ${tx.orgId} and repository_id = ${repositoryId}`
  return Boolean(row?.seen && row.seen[0] !== '' && headSha.startsWith(row.seen[0]) && !row.seen[1])
}

/** Those of the pull requests that have a comment of ours beside a line: people can answer there. */
async function withComments(tx: OrgTx, repositoryId: string, numbers: readonly number[]): Promise<Set<number>> {
  if (numbers.length === 0) return new Set()
  const rows = await tx.named('review.with_comments')<{ n: number }>`
    select distinct pr_number as n from pull_request_review_findings where org_id = ${tx.orgId} and repository_id = ${repositoryId} and pr_number = any(${[...numbers]}::int[]) and comment_id is not null`
  return new Set(rows.map((r) => r.n))
}

export function registerLookJobs(registry: JobRegistry, envOf: () => ReviewEnv | null): void {
  registry.register(LOOK_SWEEP_JOB, {
    maxAttempts: 1,
    samplePayload: {},
    schedule: { everySeconds: LOOK_EVERY_SECONDS },
    async handler() {
      const env = envOf()
      if (env) await lookSweep(env)
    },
  })
  registry.register(LOOK_JOB, {
    maxAttempts: 1,
    samplePayload: { repositoryId: '01a2273d-97a2-7000-9e62-0000000000d1' },
    async handler(payload, ctx) {
      const env = envOf()
      if (env && ctx.orgId && typeof payload.repositoryId === 'string' && UUID.test(payload.repositoryId)) await look(env, ctx.orgId, payload.repositoryId)
    },
  })
}
