/**
 * The routes of the automatic review (PRQ-1; packages/platform-client/src/schemas/reviews.ts has their shapes and who may call them).
 *
 * What was found quotes the code of a repository. So where an organisation says that people see only the repositories that they can open on the Git host
 * (BRN-4), a person gets the reviews of those only, and 404 for the others; a service token, behind which there is no person, those of public ones.
 */
import type { REVIEW_ROUTES, ReviewFinding, PullRequestReview, ReviewRepository } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { orgGitSettings } from '../modules/git/git-settings.ts'
import { personRepositoryAccess } from '../modules/git/person-access.ts'
import { cut } from '../modules/identity/store.ts'
import { requireBudget } from '../modules/usage/budget-gate.ts'
import { reviewEnv, type ReviewEnv } from './env.ts'
import { finishReview } from './finish.ts'
import { fixesOf, fixOnCard, startFix, type FixThread } from './fix.ts'
import { canBeReviewed, pullRequestUrl, REVIEW_PROVIDERS } from './hosts.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { enqueueShow, findingsOf, newestReview, readFinding, reviewRepository, setFindingStatus, type FindingRow, type ReviewRepositoryRow, type ReviewRow } from './store.ts'
import { countsNow } from './summary.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one costs what a review costs, or a thread. */
const AGAIN: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const OWN_AUDIT = 'the review module writes its own audit rows in the same transaction as the change'
const NOT_READ_SHOWN = 300

/** Who asks: null for a service token, behind which there is no person. */
function personOf(ctx: RequestContext): string | null {
  const p = ctx.principal
  if (p.kind === 'user' || p.kind === 'oauth') return p.userId
  return p.kind === 'api_token' && p.tokenKind === 'personal' ? p.userId : null
}

const signedIn = (ctx: RequestContext): string => {
  if (ctx.principal.kind !== 'user') throw new ApiError('unauthenticated')
  return ctx.principal.userId
}

const sourceOf = (ctx: RequestContext) => ({ requestId: ctx.requestId, ip: ctx.clientIp, userAgent: cut(ctx.headers.get('user-agent'), 512) })

export function reviewHandlers(deps: AppDeps): Handlers<typeof REVIEW_ROUTES> {
  let made: ReviewEnv | null = null
  const env = () => (made ??= reviewEnv(deps))

  /** The repository, when this person may read what is written about its code; else 404, as for one that does not exist. */
  const readable = async (ctx: RequestContext, orgId: string, which: { repositoryId: string } | { fullName: string }): Promise<ReviewRepositoryRow> => {
    const person = personOf(ctx)
    const { repository, isLimited } = await deps.db.withOrg(
      orgId,
      async (tx) => {
        const id = 'repositoryId' in which ? which.repositoryId : await idByName(tx, which.fullName)
        return { repository: id === null ? null : await reviewRepository(tx, id), isLimited: (await orgGitSettings(tx)).agentReadsPersonAccess }
      },
      { ...(person ? { userId: person } : {}), name: 'review.readable' },
    )
    if (!repository || !canBeReviewed(repository.provider)) throw new ApiError('not_found')
    if (!isLimited || !repository.isPrivate) return repository
    const access = person && (await personRepositoryAccess({ db: deps.db, git: deps.git, now: deps.now }, { orgId, userId: person, repositoryIds: [repository.id] }))
    if (!access || !access.readable.includes(repository.id)) throw new ApiError('not_found')
    return repository
  }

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

    'reviews.repositories.update': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const { setting, isOff } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await tx.named('review.setting_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.setting:${params.repositoryId}`}, 0))`
            const before = await reviewRepository(tx, params.repositoryId)
            if (!before || before.isRemoved) throw new ApiError('not_found')
            if (!canBeReviewed(before.provider)) throw new ApiError('conflict', 'Pull requests of this code host cannot be reviewed yet.', { details: { reason: 'host_not_supported' } })
            const forks = body.forks ?? before.forks
            const at = new Date(deps.now())
            const isChanged = before.isOn !== body.isOn || before.forks !== forks
            const [row] = isChanged
              ? await tx.named('review.setting_put')<{ changedAt: Date }>`
                  insert into review_repositories (org_id, repository_id, is_on, forks, changed_by, changed_at) values (${tx.orgId}, ${before.id}, ${body.isOn}, ${forks}, ${userId}, ${at})
                  on conflict (org_id, repository_id) do update set is_on = excluded.is_on, forks = excluded.forks, changed_by = excluded.changed_by, changed_at = excluded.changed_at returning changed_at as "changedAt"`
              : await tx.named('review.setting')<{ changedAt: Date }>`select changed_at as "changedAt" from review_repositories where org_id = ${tx.orgId} and repository_id = ${before.id}`
            if (isChanged) {
              await deps.auditSink.record({
                action: 'review.repository_changed', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: before.id }, outcome: 'success',
                details: { is_on: body.isOn, forks, was_on: before.isOn, had_forks: before.forks }, ...sourceOf(ctx),
              }, tx)
            }
            if (!body.isOn) {
              const open = await tx.named('review.setting_open')<{ id: string }>`select id from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${before.id} and finished_at is null for update`
              for (const { id } of open) await finishReview(env(), tx, id, { status: 'canceled', reason: 'switched_off' })
            }
            const setting: z.input<typeof ReviewRepository> = { repositoryId: before.id, isOn: body.isOn, forks, changedAt: row?.changedAt.toISOString() ?? null }
            return { setting, isOff: before.isOn && !body.isOn }
          },
          { userId, name: 'review.setting' },
        )
        if (isOff) {
          // after the commit: a workspace that is left over sleeps, and goes with the daily tidying up
          await deps.runners.retireReviewWorkspaces(params.orgId, params.repositoryId, { userId, requestId: ctx.requestId }).catch((err: unknown) =>
            ctx.log.warn('The workspace of the reviews was not deleted', { event: 'review.workspace_left', org_id: params.orgId, repository_id: params.repositoryId, error: err instanceof Error ? err.name : 'error' }))
        }
        return setting
      },
    },

    'reviews.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const repository = await readable(ctx, params.orgId, query.repositoryId !== undefined ? { repositoryId: query.repositoryId } : { fullName: query.repository! })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const row = await newestReview(tx, repository.id, query.number)
            const findings = await findingsOf(tx, repository.id, query.number)
            const shown = findings.filter((f) => isShown(f, row))
            const fixes = await fixesOf(tx, shown.flatMap((f) => f.fixThreadId ?? []))
            return { repositoryId: repository.id, isOn: repository.isOn && !repository.isRemoved, review: row && reviewJson(row, shown), findings: shown.map((f) => findingJson(f, repository, fixes, env().publicUrl)) }
          },
          { name: 'review.get' },
        )
      },
    },

    'reviews.again': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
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
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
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

/** By `owner/name`, as the host writes it in whatever letters; one that was removed and connected again is there twice. */
async function idByName(tx: OrgTx, fullName: string): Promise<string | null> {
  const rows = await tx.named('review.repository_by_name')<{ id: string; provider: string }>`
    select id, provider from repositories where org_id = ${tx.orgId} and lower(full_name) = ${fullName.toLowerCase()} order by removed_at is null desc, id desc limit 100`
  return rows.find((r) => canBeReviewed(r.provider))?.id ?? null
}

/** Not what is about to be written on the host; but what the host could not get. */
const isShown = (f: FindingRow, newest: ReviewRow | null): boolean => f.written !== null || f.status !== 'open' || (newest?.finishedAt != null && newest.status === 'failed')

function reviewJson(r: ReviewRow, findings: readonly FindingRow[]): z.input<typeof PullRequestReview> {
  const { moreFiles: _, ...counts } = countsNow(r, findings)
  return {
    id: r.id, prNumber: r.prNumber, headSha: r.headSha, status: r.status, step: r.step, reason: r.reason, summary: r.summary, counts: r.counts && counts, notRead: (r.notRead ?? []).slice(0, NOT_READ_SHOWN).map((f) => ({ path: f.path.slice(0, 1_000), why: f.why })),
    model: r.model, costUsd: r.costUsd, maxCostUsd: r.maxCostUsd, hostError: r.hostError, createdAt: r.createdAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null,
  }
}

async function withFix(tx: OrgTx, f: FindingRow, repository: ReviewRepositoryRow, publicUrl: string): Promise<z.input<typeof ReviewFinding>> {
  return findingJson(f, repository, await fixesOf(tx, f.fixThreadId ? [f.fixThreadId] : []), publicUrl)
}

function findingJson(f: FindingRow, repository: Pick<ReviewRepositoryRow, 'provider' | 'htmlUrl'>, fixes: ReadonlyMap<string, FixThread>, publicUrl: string): z.input<typeof ReviewFinding> {
  const fix = f.fixThreadId ? fixes.get(f.fixThreadId) : undefined
  return {
    id: f.id, path: f.path, side: f.side, line: f.line ?? f.saidLine, startLine: f.startLine, code: f.code, severity: f.severity, category: f.category, certainty: f.certainty, title: f.title, reason: f.reason, failure: f.failure,
    suggestion: f.suggestion, status: f.status, statusAt: f.statusAt.toISOString(), solvedSha: f.solvedSha, url: f.commentId !== null && f.written !== 'summary' ? pullRequestUrl(repository, f.prNumber, { finding: f.commentId }) : null, fix: fix ? fixOnCard(fix, publicUrl) : null,
  }
}
