/**
 * The routes of the automatic review (PRQ-1; packages/platform-client/src/schemas/reviews.ts has their shapes and who may call them).
 *
 * What was found quotes the code of a repository. So where an organisation says that people see only the repositories that they can open on the Git host
 * (BRN-4), a person gets the reviews of those only, and 404 for the others; a service token, behind which there is no person, those of public ones.
 */
import type { REVIEW_APPROVAL_ROUTES, REVIEW_ROUTES, ReviewFinding, PullRequestReview } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { requireBudget } from '../modules/usage/budget-gate.ts'
import { reviewApprovalHandlers } from './approvals/handlers.ts'
import { reviewEnv, type ReviewEnv } from './env.ts'
import { fixesOf, fixOnCard, startFix, type FixThread } from './fix.ts'
import { pullRequestUrl, REVIEW_PROVIDERS } from './hosts.ts'
import { productOf, wordsOfHost } from './hosts/words.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { readableRepository, signedIn, sourceOf } from './readable.ts'
import { pullRequestLimit } from './room.ts'
import { enqueueShow, findingsOf, newestReview, prSpentUsd, readFinding, setFindingStatus, type FindingRow, type ReviewRepositoryRow, type ReviewRow } from './store.ts'
import { countsNow } from './summary.ts'
import { reviewTeamHandlers } from './team-handlers.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one costs what a review costs, or a thread. */
const AGAIN: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const OWN_AUDIT = 'the review module writes its own audit rows in the same transaction as the change'
const NOT_READ_SHOWN = 300

export function reviewHandlers(deps: AppDeps): Handlers<typeof REVIEW_ROUTES & typeof REVIEW_APPROVAL_ROUTES> {
  let made: ReviewEnv | null = null
  const env = () => (made ??= reviewEnv(deps))

  const readable = (ctx: RequestContext, orgId: string, which: Parameters<typeof readableRepository>[3]) => readableRepository(deps, ctx, orgId, which)

  return {
    'reviews.repositories.list': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx } = orgScope(ctx)
        const rows = await tx.named('review.repositories')<{ repositoryId: string; isOn: boolean; forks: boolean; changedAt: Date | null }>`
          select r.id as "repositoryId", coalesce(s.is_on, false) as "isOn", coalesce(s.forks, false) as forks, s.changed_at as "changedAt"
          from repositories r left join review_repositories s on s.org_id = r.org_id and s.repository_id = r.id
          where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider = any(${[...REVIEW_PROVIDERS]}::text[]) order by r.full_name, r.id limit 5000`
        return { repositories: rows.map((r) => ({ ...r, changedAt: r.changedAt?.toISOString() ?? null })) }
      },
    },

    ...reviewTeamHandlers(deps, env),
    ...reviewApprovalHandlers(deps, env),

    'reviews.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const repository = await readable(ctx, params.orgId, query.repositoryId !== undefined ? { repositoryId: query.repositoryId } : query.url !== undefined ? { url: query.url } : { fullName: query.repository! })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await newestReview(tx, repository.id, query.number)
            const findings = await findingsOf(tx, repository.id, query.number)
            const shown = findings.filter((f) => isShown(f, row))
            const fixes = await fixesOf(tx, shown.flatMap((f) => f.fixThreadId ?? []))
            return { repositoryId: repository.id, isOn: repository.isOn && !repository.isRemoved, review: row && reviewJson(row, shown), findings: shown.map((f) => findingJson(f, repository, fixes, env().publicUrl)),
              spentUsd: await prSpentUsd(tx, repository.id, query.number), limitUsd: pullRequestLimit(repository, env().limits.maxCostUsd) }
          },
          { name: 'review.get' },
        )
      },
    },

    'reviews.again': {
      authz: { action: 'cowork.threads.start', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: AGAIN,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const repository = await readable(ctx, params.orgId, { repositoryId: body.repositoryId })
        if (!repository.isOn || repository.isRemoved) throw new ApiError('conflict', 'The automatic review is off for this repository.', { details: { reason: 'review_off' } })
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await requireBudget(tx, { userId, work: 'review' })
            await deps.auditSink.record({ action: 'review.requested', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success', details: { pr_number: body.number }, ...sourceOf(ctx) }, tx)
            await enqueuePullRequestJob(deps, tx.orgId, { repositoryId: repository.id, prNumber: body.number, headSha: null, deliveryId: ctx.requestId, trigger: 'person', requestedBy: userId }, tx)
          },
          { userId, name: 'review.again' },
        )
        return { queued: true as const }
      },
    },

    'reviews.findings.update': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const known = await deps.db.withOrg(params.orgId, (tx) => readFinding(tx, params.findingId), { userId, name: 'review.finding' })
        if (!known) throw new ApiError('not_found')
        const repository = await readable(ctx, params.orgId, { repositoryId: known.repositoryId })
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const before = await readFinding(tx, params.findingId, { lock: true })
            if (!before) throw new ApiError('not_found')
            if (before.status === 'solved') throw new ApiError('conflict', 'A commit solved this finding already.', { details: { reason: 'solved' } })
            const at = new Date(deps.now())
            if (await setFindingStatus(tx, before.id, body.status === 'closed' ? { status: 'closed', by: userId } : { status: 'open' }, at)) {
              await deps.auditSink.record({
                action: 'review.finding_changed', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'pull_request_review_finding', id: before.id }, outcome: 'success',
                details: { repository_id: before.repositoryId, pr_number: before.prNumber, status: body.status }, ...sourceOf(ctx),
              }, tx)
              const newest = await newestReview(tx, before.repositoryId, before.prNumber)
              if (newest) await enqueueShow(tx, newest.id, `finding:${before.id}:${body.status}:${at.getTime()}`, before.id)
            }
            return withFix(tx, (await readFinding(tx, before.id))!, repository, env().publicUrl)
          },
          { userId, name: 'review.finding_status' },
        )
      },
    },

    'reviews.findings.fix': {
      authz: { action: 'cowork.threads.start', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: AGAIN,
      audit: { none: 'startThread records cowork_thread.requested in the transaction that starts the thread' },
      async handle(ctx, { params }) {
        const userId = signedIn(ctx)
        const known = await deps.db.withOrg(params.orgId, (tx) => readFinding(tx, params.findingId), { userId, name: 'review.finding' })
        if (!known) throw new ApiError('not_found')
        const repository = await readable(ctx, params.orgId, { repositoryId: known.repositoryId })
        const finding = await startFix(env(), params.orgId, repository, known.id, { userId, request: sourceOf(ctx) })
        return deps.db.withOrg(params.orgId, (tx) => withFix(tx, finding, repository, env().publicUrl), { userId, name: 'review.finding_fix' })
      },
    },
  }
}

/** Not what is about to be written on the host; but what the host could not get. */
const isShown = (f: FindingRow, newest: ReviewRow | null): boolean => f.written !== null || f.status !== 'open' || (newest?.finishedAt != null && newest.status === 'failed')

function reviewJson(r: ReviewRow, findings: readonly FindingRow[]): z.input<typeof PullRequestReview> {
  const { moreFiles: _, partly: __, ...counts } = countsNow(r, findings)
  return {
    id: r.id, prNumber: r.prNumber, headSha: r.headSha, status: r.status, step: r.step, reason: r.reason, summary: r.summary, counts: r.counts && counts, notRead: (r.notRead ?? []).slice(0, NOT_READ_SHOWN).map((f) => ({ path: f.path.slice(0, 1_000), why: f.why })),
    model: r.model, costUsd: r.costUsd, maxCostUsd: r.maxCostUsd, rules: r.rules && { branch: r.rules.branch, files: r.rules.files }, hostError: r.hostError, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null,
  }
}

async function withFix(tx: OrgTx, f: FindingRow, repository: ReviewRepositoryRow, publicUrl: string): Promise<z.input<typeof ReviewFinding>> {
  return findingJson(f, repository, await fixesOf(tx, f.fixThreadId ? [f.fixThreadId] : []), publicUrl)
}

/** Whether its comment has the proposed change in a form that the host commits with one press: not every host does for several lines, and none for a comment at the whole file. */
const canTake = (f: FindingRow, repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>): boolean =>
  f.suggestion !== null && f.line !== null && f.written === 'line' && wordsOfHost(productOf(repository)).suggestion({ line: f.line, startLine: f.startLine, text: f.suggestion }) !== null

function findingJson(f: FindingRow, repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>, fixes: ReadonlyMap<string, FixThread>, publicUrl: string): z.input<typeof ReviewFinding> {
  const fix = f.fixThreadId ? fixes.get(f.fixThreadId) : undefined
  return {
    id: f.id, path: f.path, side: f.side, line: f.line ?? f.saidLine, startLine: f.startLine, code: f.code, severity: f.severity, category: f.category, certainty: f.certainty, title: f.title, reason: f.reason, failure: f.failure,
    suggestion: f.suggestion, canTake: canTake(f, repository), status: f.status, statusAt: f.statusAt.toISOString(), solvedSha: f.solvedSha, url: f.commentId !== null && f.written !== 'summary' ? pullRequestUrl(repository, f.prNumber, { finding: f.commentId }) : null, fix: fix ? fixOnCard(fix, publicUrl) : null,
    rule: f.rule !== null && f.rulePath !== null ? { text: f.rule, path: f.rulePath } : null,
  }
}
