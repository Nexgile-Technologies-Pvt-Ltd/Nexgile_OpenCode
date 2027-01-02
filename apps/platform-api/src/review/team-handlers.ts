/**
 * What a team says to its reviews, and what it sees of them (PRQ-2): the settings and limits of a repository, the page with the numbers and its file, the
 * rules in `REVIEW.md`, the lines that are proposed for it, and the reviews that a limit left out. packages/platform-client/src/schemas/reviews.ts has the shapes and who may call them.
 */
import { CSV_BEGIN, csvLines } from '@nexgile/shared/audit/csv'
import type { REVIEW_ROUTES, ReviewKind, ReviewMissed, ReviewSettings, ReviewStart } from '@nexgile/platform-client'
import { REVIEW_MISSED_SHOWN } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { memberAllows } from '../authz/policy.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { defaultConnectionFacts, readAiPolicy } from '../modules/ai-settings/service.ts'
import { textArray } from '../modules/directory/store.ts'
import { slugForFile } from '../modules/orgs/file-name.ts'
import { budgetEnded } from '../modules/usage/budget-gate.ts'
import { askDay } from '../specs/agent-jobs/limits.ts'
import { decideReadiness } from '../specs/agent-jobs/readiness.ts'
import { lookAtStanding } from './approvals/store.ts'
import type { ReviewEnv } from './env.ts'
import { finishReview } from './finish.ts'
import { HostTrouble } from './host.ts'
import { canBeReviewed, LOOKED_AT, pullRequestUrl, REVIEW_PROVIDERS } from './hosts.ts'
import { enqueueFirstLook, isHeard, LOOK_EVERY_SECONDS } from './look.ts'
import { kindsOf, type KindRow } from './learning.ts'
import { firstMonth, missedReviews, monthOf, monthRange, NO_NUMBERS, numbersOf, spentByRepository, type MissedRow } from './numbers.ts'
import { enqueuePullRequestJob } from './pull-request-job.ts'
import { numberedRepositories, personOf, readableRepository, signedIn, sourceOf } from './readable.ts'
import { LEAST_ROOM_USD, roomIn, type Spent } from './room.ts'
import { addLine, proposedLine } from './rule-line.ts'
import { keptRules, readRules, type BranchRules } from './rules-source.ts'
import { enqueueShow, reviewRepository, settingColumns, type ReviewRepositoryRow } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each one asks the code host, or writes there. */
const HOST_WRITES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 3600 }
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 3600 }
const OWN_AUDIT = 'the review module writes its own audit rows in the same transaction as the change'
/** One press makes up for so many reviews; the page offers the rest again. */
const MAKE_UP_AT_ONCE = 500
/** After the check stops holding merges back, or holds them back again, the checks of so many pull requests say so. */
const CHECKS_AGAIN = 200
const CHECKS_AGAIN_DAYS = 30

type Routes = Pick<
  typeof REVIEW_ROUTES,
  'reviews.repositories.update' | 'reviews.overview' | 'reviews.numbers.export' | 'reviews.missed.run' | 'reviews.rules.get' | 'reviews.rules.add' | 'reviews.kinds.update'
>

/** The parts of a setting that a person changes, by their names in the audit log. */
const FIELDS = {
  isOn: 'is_on', forks: 'forks', drafts: 'drafts', branches: 'branches', authors: 'authors', authorsNot: 'authors_not', pathsNot: 'paths_not', strictness: 'strictness', language: 'language', holdsMerge: 'holds_merge',
  limitPrUsd: 'limit_pr_usd', limitDayUsd: 'limit_day_usd', limitMonthUsd: 'limit_month_usd',
} as const satisfies Partial<Record<keyof ReviewRepositoryRow, string>>
type Field = keyof typeof FIELDS
type Settings = Pick<ReviewRepositoryRow, Field>
const FIELD_NAMES = Object.keys(FIELDS) as Field[]

const settingsJson = (s: Settings & { id: string; version: number }, changedAt: Date | null): z.input<typeof ReviewSettings> => ({
  repositoryId: s.id, isOn: s.isOn, forks: s.forks, drafts: s.drafts, branches: [...s.branches], authors: [...s.authors], authorsNot: [...s.authorsNot], pathsNot: [...s.pathsNot], strictness: s.strictness, language: s.language,
  holdsMerge: s.holdsMerge, limitPrUsd: s.limitPrUsd, limitDayUsd: s.limitDayUsd, limitMonthUsd: s.limitMonthUsd, version: s.version, changedAt: changedAt?.toISOString() ?? null,
})

const kindJson = (k: KindRow): z.input<typeof ReviewKind> => ({
  kind: k.kind, state: k.state, closed: k.closed, line: k.line ?? proposedLine(k.kind), pullRequest: k.prNumber !== null && k.prUrl !== null ? { number: k.prNumber, url: k.prUrl } : null, changedAt: (k.decidedAt ?? k.createdAt).toISOString(),
})

/** How a review of the repository begins: the host tells of a pull request, or Nexgile looks. */
const startJson = (r: { provider: string; heardAt: Date | null; lookedAt: Date | null }, now: number): z.input<typeof ReviewStart> =>
  LOOKED_AT.includes(r.provider)
    ? { by: isHeard(r, now) ? 'webhook' : 'look', heardAt: r.heardAt?.toISOString() ?? null, lookedAt: r.lookedAt?.toISOString() ?? null, everyMinutes: LOOK_EVERY_SECONDS / 60 }
    : { by: 'webhook', heardAt: null, lookedAt: null, everyMinutes: null }

const uniqueText = (list: readonly string[]): string[] => [...new Set(list)]

export function reviewTeamHandlers(deps: AppDeps, env: () => ReviewEnv): Handlers<Routes> {
  return {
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
            if (!canBeReviewed(before.provider)) throw new ApiError('conflict', 'Pull requests of this code host cannot be reviewed.', { details: { reason: 'host_not_supported' } })
            const said: Partial<Settings> = Object.fromEntries(FIELD_NAMES.filter((f) => body[f] !== undefined).map((f) => [f, Array.isArray(body[f]) ? uniqueText(body[f] as string[]) : body[f]]))
            const next = { ...before, ...said }
            const changed = FIELD_NAMES.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(next[f]))
            // the second of two who change it at the same moment is told, unless both wanted the same
            if (body.version !== undefined && body.version !== before.version && changed.length > 0) {
              throw new ApiError('conflict', 'Somebody changed these settings since you opened them.', { details: { reason: 'changed_meanwhile', version: before.version } })
            }
            const at = new Date(deps.now())
            if (changed.length === 0) {
              const [row] = await tx.named('review.setting')<{ changedAt: Date }>`select changed_at as "changedAt" from review_repositories where org_id = ${tx.orgId} and repository_id = ${before.id}`
              return { setting: settingsJson(before, row?.changedAt ?? null), isOff: false }
            }
            const version = before.version + 1
            await tx.named('review.setting_put')`
              insert into review_repositories (org_id, repository_id, is_on, forks, drafts, branches, authors, authors_not, paths_not, strictness, language, holds_merge, limit_pr_usd, limit_day_usd, limit_month_usd, version, changed_by, changed_at)
              values (${tx.orgId}, ${before.id}, ${next.isOn}, ${next.forks}, ${next.drafts}, ${textArray(next.branches)}::text[], ${textArray(next.authors)}::text[], ${textArray(next.authorsNot)}::text[], ${textArray(next.pathsNot)}::text[],
                ${next.strictness}, ${next.language}, ${next.holdsMerge}, ${next.limitPrUsd}, ${next.limitDayUsd}, ${next.limitMonthUsd}, ${version}, ${userId}, ${at})
              on conflict (org_id, repository_id) do update set is_on = excluded.is_on, forks = excluded.forks, drafts = excluded.drafts, branches = excluded.branches, authors = excluded.authors, authors_not = excluded.authors_not,
                paths_not = excluded.paths_not, strictness = excluded.strictness, language = excluded.language, holds_merge = excluded.holds_merge, limit_pr_usd = excluded.limit_pr_usd, limit_day_usd = excluded.limit_day_usd,
                limit_month_usd = excluded.limit_month_usd, version = excluded.version, changed_by = excluded.changed_by, changed_at = excluded.changed_at,
                open_seen = case when excluded.is_on and not review_repositories.is_on then null else review_repositories.open_seen end, looked_at = case when excluded.is_on and not review_repositories.is_on then null else review_repositories.looked_at end`
            await deps.auditSink.record({
              action: 'review.repository_changed', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: before.id }, outcome: 'success',
              details: { is_on: next.isOn, forks: next.forks, was_on: before.isOn, had_forks: before.forks, changed: changed.map((f) => FIELDS[f]), ...limitsOf(changed, before, next) }, ...sourceOf(ctx),
            }, tx)
            if (!next.isOn) {
              const open = await tx.named('review.setting_open')<{ id: string }>`select id from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${before.id} and finished_at is null for update`
              for (const { id } of open) await finishReview(env(), tx, id, { status: 'canceled', reason: 'switched_off' })
              await lookAtStanding(tx, before.id, deps.now())
            } else if (changed.includes('holdsMerge')) await showChecksAgain(tx, before.id, version, at)
            if (next.isOn && !before.isOn && LOOKED_AT.includes(before.provider)) await enqueueFirstLook(deps.db, tx, tx.orgId, before.id, version)
            return { setting: settingsJson({ ...next, version }, at), isOff: before.isOn && !next.isOn }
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

    'reviews.overview': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { standing } = ctx.org!
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { ids, problem } = await numberedRepositories(deps, ctx, params.orgId, standing)
        const now = deps.now()
        const month = query.month ?? monthOf(new Date(now))
        const isAdmin = personOf(ctx) !== null && memberAllows(standing, 'git.installation.manage')
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const only = ids === null ? tx.fragment`true` : tx.fragment`r.id = any(${textArray([...ids])}::uuid[])`
            const rows = await tx.named('review.overview')<Settings & { id: string; version: number; fullName: string; provider: string; htmlUrl: string | null; defaultBranch: string | null; changedAt: Date | null; proposed: number; missingRight: string | null; missingFor: 'read' | 'comments' | 'status'; missingSince: Date | null; heardAt: Date | null; lookedAt: Date | null }>`
              select r.id, r.full_name as "fullName", r.provider, r.html_url as "htmlUrl", r.default_branch as "defaultBranch", s.changed_at as "changedAt", s.heard_at as "heardAt", s.looked_at as "lookedAt",
                s.missing_right as "missingRight", s.missing_for as "missingFor", s.missing_since as "missingSince", ${settingColumns(tx)}, coalesce(k.n, 0) as proposed
              from repositories r left join review_repositories s on s.org_id = r.org_id and s.repository_id = r.id
                left join (select repository_id, count(*)::int as n from review_kinds where org_id = ${tx.orgId} and state = 'proposed' group by 1) k on k.repository_id = r.id
              where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider = any(${[...REVIEW_PROVIDERS]}::text[]) and ${only} order by coalesce(s.is_on, false) desc, lower(r.full_name), r.id limit 5000`
            const numbers = new Map((await numbersOf(tx, monthRange(month), ids)).map((n) => [n.repositoryId, n]))
            const spent = await spentByRepository(tx, ids, now)
            const missed = isAdmin ? await missedOf(tx, null, now, REVIEW_MISSED_SHOWN + 1) : []
            return {
              month,
              since: await firstMonth(tx),
              usualPrUsd: env().limits.maxCostUsd,
              repositories: rows.map((r) => {
                const { month: _m, repositoryId: _r, ...n } = numbers.get(r.id) ?? { month, repositoryId: r.id, ...NO_NUMBERS }
                const s = spent.get(r.id) ?? { dayUsd: 0, monthUsd: 0 }
                return {
                  repositoryId: r.id, fullName: r.fullName, provider: r.provider, url: r.htmlUrl, defaultBranch: r.defaultBranch, settings: settingsJson(r, r.changedAt), numbers: n,
                  spentDayUsd: s.dayUsd, spentMonthUsd: s.monthUsd, limitReached: limitReached(r, s), proposed: r.proposed, start: startJson(r, now), missingRight: r.missingRight !== null && r.missingSince !== null ? { right: r.missingRight, for: r.missingFor, since: r.missingSince.toISOString() } : null,
                }
              }),
              problem,
              missed: missed.slice(0, REVIEW_MISSED_SHOWN).map((m) => m.json),
              missedMore: missed.length > REVIEW_MISSED_SHOWN,
            }
          },
          { name: 'review.overview' },
        )
      },
    },

    'reviews.numbers.export': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: FILES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const { standing } = ctx.org!
        const { ids } = await numberedRepositories(deps, ctx, params.orgId, standing)
        const p = ctx.principal
        const { rows, slug } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const numbers = await numbersOf(tx, monthRange(query.from, query.to), ids)
            const names = new Map((await tx.named('review.export_names')<{ id: string; fullName: string }>`
              select id, full_name as "fullName" from repositories where org_id = ${tx.orgId} and id = any(${textArray([...new Set(numbers.map((n) => n.repositoryId))])}::uuid[])`).map((r) => [r.id, r.fullName]))
            await deps.auditSink.record({
              action: 'review.numbers_exported', orgId: tx.orgId, actor: p.kind === 'api_token' ? { type: 'api_token', id: p.tokenId } : { type: 'user', id: personOf(ctx)! }, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
              details: { from: query.from, to: query.to, rows: numbers.length }, ...sourceOf(ctx),
            }, tx)
            const sorted = numbers.map((n) => ({ ...n, name: names.get(n.repositoryId) ?? n.repositoryId })).sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : a.name.localeCompare(b.name, 'en')))
            return { rows: sorted, slug: await slugForFile(tx) }
          },
          { name: 'review.export' },
        )
        const { separator } = query
        const columns = ['month', 'repository', 'pull_requests', 'must_be_fixed', 'should_be_fixed', 'notes', 'repaired', 'closed_as_no_problem', 'cost_usd', 'cost_usd_for_each_pull_request']
        const money = (n: number): string => (separator === 'semicolon' ? n.toFixed(6).replace('.', ',') : n.toFixed(6))
        const table = rows.map((r) => [r.month, r.name, r.pullRequests, r.must, r.should, r.note, r.solved, r.closed, money(r.costUsd), r.pullRequests > 0 ? money(r.costUsd / r.pullRequests) : ''].map(String))
        // for a program: commas, and no mark at the beginning; for a spreadsheet: what its region takes
        const text = separator ? CSV_BEGIN + csvLines([columns, ...table], separator) : csvLines([columns, ...table])
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${slug}-reviews-${query.from}-${query.to}.csv"`)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: new Blob([text]).stream() as ReadableStream<Uint8Array>, contentType: 'text/csv' }
      },
    },

    'reviews.missed.run': {
      authz: { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: HOST_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            if (body.repositoryId && !(await reviewRepository(tx, body.repositoryId))) throw new ApiError('not_found')
            const missed = (await missedOf(tx, body.repositoryId ?? null, deps.now(), MAKE_UP_AT_ONCE)).filter((m) => m.json.mayBegin)
            for (const { row } of missed) {
              await enqueuePullRequestJob(deps, tx.orgId, { repositoryId: row.repositoryId, prNumber: row.prNumber, headSha: null, deliveryId: `make-up:${row.at.getTime()}:${ctx.requestId}`, trigger: 'host', requestedBy: null, makeUp: true }, tx)
            }
            if (missed.length > 0) {
              await deps.auditSink.record({
                action: 'review.made_up', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success',
                details: { ...(body.repositoryId ? { repository_id: body.repositoryId } : {}), pull_requests: missed.length }, ...sourceOf(ctx),
              }, tx)
            }
            return { queued: missed.length }
          },
          { userId, name: 'review.make_up' },
        )
      },
    },

    'reviews.rules.get': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const repository = await readableRepository(deps, ctx, params.orgId, { repositoryId: params.repositoryId })
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const branch = await defaultBranchOf(params.orgId, repository.id)
        let rules: BranchRules | null = null
        let problem: 'access_lost' | 'unavailable' | null = null
        if (branch !== null && !repository.isRemoved) {
          try {
            rules = await readRules(env(), params.orgId, repository, branch, null)
          } catch (err) {
            if (!(err instanceof HostTrouble)) throw err
            problem = err.kind === 'lost' ? 'access_lost' : 'unavailable'
          }
        }
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            // the code host is away: what stood there when it was read last is better than nothing
            const known = rules ?? (branch === null ? null : await keptRules(tx, repository.id, branch))
            return {
              repositoryId: repository.id, branch, commit: known?.commit ?? null, readAt: known?.readAt.toISOString() ?? null, problem,
              files: (known?.files ?? []).map((f) => ({ path: f.path, state: f.state, text: f.text })), kinds: (await kindsOf(tx, repository.id)).map(kindJson),
            }
          },
          { name: 'review.rules' },
        )
      },
    },

    'reviews.rules.add': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: HOST_WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const repository = await readableRepository(deps, ctx, params.orgId, { repositoryId: params.repositoryId })
        if (repository.isRemoved) throw new ApiError('not_found')
        await addLine(env(), params.orgId, repository, await defaultBranchOf(params.orgId, repository.id), { kind: body.kind, line: body.line, userId }, async (tx, added) => {
          await deps.auditSink.record({
            action: 'review.rule_added', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success', details: { ...(added.pullRequest ? { pr_number: added.pullRequest.number } : {}) }, ...sourceOf(ctx),
          }, tx)
        })
        return kindOf(params.orgId, repository.id, body.kind)
      },
    },

    'reviews.kinds.update': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const repository = await readableRepository(deps, ctx, params.orgId, { repositoryId: params.repositoryId })
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(deps.now())
            const [before] = await tx.named('review.kind_state')<{ state: string }>`select state from review_kinds where org_id = ${tx.orgId} and repository_id = ${repository.id} and kind = ${body.kind} for update`
            if (!before) throw new ApiError('not_found')
            if (before.state === body.state) return
            // the line is in a pull request, or the kind is written again: there is nothing to put off
            if (body.state === 'later' && before.state !== 'proposed') throw new ApiError('conflict', 'Somebody decided about this line already.', { details: { reason: 'decided', state: before.state } })
            await tx.named('review.kind_put')`
              update review_kinds set state = ${body.state}, since = ${body.state === 'again' ? at : null}, decided_by = ${userId}, decided_at = ${at} where org_id = ${tx.orgId} and repository_id = ${repository.id} and kind = ${body.kind}`
            await deps.auditSink.record({
              action: 'review.kind_changed', orgId: tx.orgId, actor: { type: 'user', id: userId }, target: { type: 'repository', id: repository.id }, outcome: 'success', details: { state: body.state }, ...sourceOf(ctx),
            }, tx)
          },
          { userId, name: 'review.kind_change' },
        )
        return kindOf(params.orgId, repository.id, body.kind)
      },
    },
  }

  async function defaultBranchOf(orgId: string, repositoryId: string): Promise<string | null> {
    const rows = await deps.db.withOrg(orgId, (tx) => tx.named('review.default_branch')<{ branch: string | null }>`select default_branch as branch from repositories where org_id = ${tx.orgId} and id = ${repositoryId}`, { name: 'review.default_branch' })
    return rows[0]?.branch ?? null
  }

  async function kindOf(orgId: string, repositoryId: string, kind: string): Promise<z.input<typeof ReviewKind>> {
    const found = (await deps.db.withOrg(orgId, (tx) => kindsOf(tx, repositoryId, kind), { name: 'review.kind' }))[0]
    if (!found) throw new ApiError('not_found')
    return kindJson(found)
  }

  /** The missed reviews, each with whether it may begin now: its repository, the limits, the day, the budget and the AI connection have room for it. */
  async function missedOf(tx: OrgTx, repositoryId: string | null, now: number, limit: number): Promise<Array<{ row: MissedRow; json: z.input<typeof ReviewMissed> }>> {
    const rows = await missedReviews(tx, repositoryId, now, limit)
    if (rows.length === 0) return []
    const repositories = new Map<string, ReviewRepositoryRow>()
    for (const id of new Set(rows.map((r) => r.repositoryId))) repositories.set(id, (await reviewRepository(tx, id))!)
    const spent = await spentByRepository(tx, [...repositories.keys()], now)
    const isOpen = await mayAgentsWork(tx, now)
    return rows.map((row) => {
      const repository = repositories.get(row.repositoryId)!
      const { usd } = roomIn(repository, env().limits.maxCostUsd, { ...(spent.get(row.repositoryId) ?? { dayUsd: 0, monthUsd: 0 }), prUsd: row.prSpentUsd, heldUsd: 0 })
      return { row, json: { repositoryId: row.repositoryId, prNumber: row.prNumber, url: pullRequestUrl(repository, row.prNumber), reason: row.reason, at: row.at.toISOString(), mayBegin: isOpen && repository.isOn && usd >= LEAST_ROOM_USD } }
    })
  }

  async function mayAgentsWork(tx: OrgTx, now: number): Promise<boolean> {
    const { usesAi } = await readAiPolicy(tx)
    if (!decideReadiness({ flagOn: true, connection: usesAi ? await defaultConnectionFacts(tx, null) : null }, false).ready) return false
    if (await budgetEnded(tx, { userId: null, work: 'review' })) return false
    return (await askDay(tx, env().orgDailyCostUsd, LEAST_ROOM_USD, now)).roomUsd >= LEAST_ROOM_USD
  }
}

/** Which limit of the repository is used up now; the longer one, when both are. */
function limitReached(limits: Pick<Settings, 'limitPrUsd' | 'limitDayUsd' | 'limitMonthUsd'>, s: Pick<Spent, 'dayUsd' | 'monthUsd'>): 'day' | 'month' | null {
  const { usd, by } = roomIn({ ...limits, limitPrUsd: null }, Number.MAX_SAFE_INTEGER / 10_000, { ...s, prUsd: 0, heldUsd: 0 })
  return usd < LEAST_ROOM_USD && by !== 'pull_request' ? by : null
}

/** Limits are numbers that somebody has to answer for: the audit log has the one before and the new one. */
function limitsOf(changed: readonly Field[], before: Settings, next: Settings): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const f of ['limitPrUsd', 'limitDayUsd', 'limitMonthUsd'] as const) {
    if (!changed.includes(f)) continue
    out[`old_${FIELDS[f]}`] = before[f]
    out[`new_${FIELDS[f]}`] = next[f]
  }
  return out
}

/** The checks of the newest reviews say what the new setting says: a merge is held back, or not any more. */
async function showChecksAgain(tx: OrgTx, repositoryId: string, version: number, at: Date): Promise<void> {
  const rows = await tx.named('review.checks_again')<{ id: string }>`
    select id from (select distinct on (pr_number) id, status, counts, created_at from pull_request_reviews where org_id = ${tx.orgId} and repository_id = ${repositoryId} and created_at > ${new Date(at.getTime() - CHECKS_AGAIN_DAYS * 86_400_000)} and not is_over order by pr_number, created_at desc, id desc) n
    where status = 'completed' order by created_at desc limit ${CHECKS_AGAIN}`
  for (const { id } of rows) await enqueueShow(tx, id, `setting:${version}`)
}
