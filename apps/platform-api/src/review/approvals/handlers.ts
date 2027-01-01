/**
 * The routes of the approvals by a rule (PRQ-9; packages/platform-client/src/schemas/review-approvals.ts has their shapes and who may call them).
 *
 * A route changes only what Nexgile knows: what stands at a code host is taken back by the job, which each change queues in its own transaction. A record names a file,
 * a check or an account of a repository, so a person sees those of the repositories whose reviews they may read.
 */
import type { ApprovalConditions, ApprovalRecord, ApprovalRule, ApprovalsOverview, ApprovalView, ApprovalWhy, REVIEW_APPROVAL_ROUTES } from '@nexgile/platform-client'
import { APPROVAL_RULES_MAX } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { z } from 'zod'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { memberAllows } from '../../authz/policy.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { textArray } from '../../modules/directory/store.ts'
import { requireRecentAuth } from '../../modules/identity/recent-auth.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import type { ReviewEnv } from '../env.ts'
import { canBeReviewed, pullRequestUrl } from '../hosts.ts'
import { numberedRepositories, personOf, readableRepository, signedIn, sourceOf } from '../readable.ts'
import { reviewRepository } from '../store.ts'
import { approvesFrom, DAY_MS, isOtherRule, watchDay } from './rules.ts'
import { allRules, conditionsOf, enqueueApproval, forgetOpenJudgements, lockOf, markTaking, putLock, readApproval, readRule,  setRule, stopApproving, type ApprovalRow, type RuleRow } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const OWN_AUDIT = 'the review module writes its own audit rows in the same transaction as the change'
/** Letting a rule approve, or saying what it approves, takes a person who has just signed in. */
const RECENT_AUTH_SECONDS = 300
/** A new rule looks at the pull requests of the last weeks that are open, so that it says something from its first day on. */
const FIRST_LOOKS = 100
const FIRST_LOOK_DAYS = 30

const personName = (tx: OrgTx, id: ReturnType<OrgTx['fragment']>) => tx.fragment`(select left(u.display_name, 200) from users u where u.id = ${id})`
const named = (name: string | null): { name: string } | null => (name === null ? null : { name })

const audited = (ctx: RequestContext, orgId: string) => ({ orgId, actor: { type: 'user' as const, id: signedIn(ctx) }, outcome: 'success' as const, ...sourceOf(ctx) })
const ruleTarget = (id: string) => ({ type: 'review_approval_rule', id })
const conditionDetails = (c: ApprovalConditions) => ({ paths: c.paths.length, max_lines: c.maxLines, accounts: c.authors.length, checks: c.checks.length, max_per_day: c.maxPerDay })
const sameConditions = (a: ApprovalConditions, b: ApprovalConditions) => !isOtherRule(a, b)

/** What the rules did with the pull requests that they watched with the conditions that they have now. */
async function rulesJson(tx: OrgTx, rules: readonly RuleRow[], isLockOpen: boolean, now: number): Promise<Array<z.input<typeof ApprovalRule>>> {
  if (rules.length === 0) return []
  const ids = rules.map((r) => r.id)
  const about = new Map(
    (await tx.named('review.approval_rule_names')<{ id: string; repositoryId: string; fullName: string; provider: string; isReviewed: boolean; createdBy: string | null; changedBy: string | null }>`
      select a.id, r.id as "repositoryId", r.full_name as "fullName", r.provider, coalesce(s.is_on, false) and r.removed_at is null as "isReviewed", ${personName(tx, tx.fragment`a.created_by`)} as "createdBy", ${personName(tx, tx.fragment`a.changed_by`)} as "changedBy"
      from review_approval_rules a join repositories r on r.org_id = a.org_id and r.id = a.repository_id left join review_repositories s on s.org_id = r.org_id and s.repository_id = r.id
      where a.org_id = ${tx.orgId} and a.id = any(${textArray(ids)}::uuid[])`).map((r) => [r.id, r]),
  )
  const counts = new Map(
    (await tx.named('review.approval_counts')<{ id: string; would: number; approved: number; agreed: number; differed: number; open: number; own: number }>`
      select u.id, count(*) filter (where v.state = 'would')::int as would, count(*) filter (where v.state in ('approving', 'approved', 'taking', 'withdrawn'))::int as approved,
        count(*) filter (where v.decided = 'agreed')::int as agreed, count(*) filter (where v.decided = 'differed')::int as differed, count(*) filter (where v.id is not null and v.decided is null and v.superseded_at is null)::int as open,
        (select count(distinct o.pr_number)::int from review_approvals o where o.org_id = u.org_id and o.rule_id = u.id and o.state = 'no' and o.why = 'own' and o.created_at >= u.watch_since) as own
      from review_approval_rules u left join review_approvals v on v.org_id = u.org_id and v.rule_id = u.id and v.given_at >= u.watch_since and v.state <> 'refused'
      where u.org_id = ${tx.orgId} and u.id = any(${textArray(ids)}::uuid[]) group by u.org_id, u.id, u.watch_since`).map((r) => [r.id, r]),
  )
  // CTL-5: the rule of a repository that the reader may not read at the Git host is not there
  return rules.flatMap((r) => {
    const [a, n] = [about.get(r.id), counts.get(r.id)!]
    if (!a) return []
    const from = approvesFrom(r.watchSince)
    return [{
      ...conditionsOf(r), id: r.id, repository: { id: a.repositoryId, fullName: a.fullName, provider: a.provider, isReviewed: a.isReviewed }, state: r.state, version: r.version, watchSince: r.watchSince.toISOString(), watchDay: watchDay(r.watchSince, now),
      approvesFrom: from.toISOString(), approvesSince: r.approveSince?.toISOString() ?? null, waitsFor: now < from.getTime() ? 'days' : !isLockOpen ? 'lock' : null,
      counts: { would: n.would, approved: n.approved, agreed: n.agreed, differed: n.differed, open: n.open }, ownPullRequests: n.own, createdBy: named(a.createdBy), changedBy: named(a.changedBy), changedAt: r.changedAt.toISOString(),
    }]
  })
}

type RecordRow = ApprovalRow & { fullName: string; provider: string; htmlUrl: string | null; title: string | null; takenName: string | null; us: string }

const recordJson = (r: RecordRow, mayTakeBack: boolean): z.input<typeof ApprovalRecord> => ({
  id: r.id, ruleId: r.ruleId, rule: 'paths' in r.rule ? r.rule : null, repository: { id: r.repositoryId, fullName: r.fullName, provider: r.provider }, number: r.prNumber, title: r.title, url: pullRequestUrl(r, r.prNumber), commit: r.headSha, state: r.state, why: r.why,
  about: r.about, files: r.files, lines: r.lines, findings: r.findings, checks: r.checks, hostSays: r.hostSays, givenAt: r.givenAt?.toISOString() ?? null, takenAt: r.takenAt?.toISOString() ?? null, takenBy: named(r.takenName), decided: r.decided, decidedHow: r.decidedHow,
  isOld: r.supersededAt !== null && r.decided === null, createdAt: r.createdAt.toISOString(), mayTakeBack: mayTakeBack && isTakeable(r),
})

/** An approval of a pull request that is open still: what is merged is merged. */
const isTakeable = (a: Pick<ApprovalRow, 'state' | 'decided'>): boolean => (a.state === 'approving' || a.state === 'approved') && a.decided === null

const VIEWS: Record<ApprovalView, readonly ApprovalRow['state'][]> = {
  fits: ['would', 'approving', 'approved', 'taking', 'withdrawn', 'refused'], approved: ['approving', 'approved', 'taking'], withdrawn: ['withdrawn', 'refused'], left_out: ['no', 'waits'],
}

const recordColumns = (tx: OrgTx) => tx.fragment`
  a.id, a.repository_id as "repositoryId", a.rule_id as "ruleId", a.rule, a.pr_number as "prNumber", a.head_sha as "headSha", a.review_id as "reviewId", a.state, a.why, a.about, a.files, a.lines, a.findings, a.checks, a.host_ref as "hostRef", a.host_says as "hostSays",
  a.given_at as "givenAt", a.taken_by as "takenBy", a.taken_at as "takenAt", a.decided, a.decided_how as "decidedHow", a.decided_at as "decidedAt", a.superseded_at as "supersededAt", a.looked_at as "lookedAt", a.created_at as "createdAt", a.changed_at as "changedAt",
  r.full_name as "fullName", r.provider, r.html_url as "htmlUrl", p.title, ${personName(tx, tx.fragment`a.taken_by`)} as "takenName", (extract(epoch from a.created_at) * 1000000)::bigint::text as us`
const RECORDS = (tx: OrgTx) => tx.fragment`
  review_approvals a join repositories r on r.org_id = a.org_id and r.id = a.repository_id left join pull_requests p on p.org_id = a.org_id and p.repository_id = a.repository_id and p.number = a.pr_number`

const likeOf = (text: string): string => `%${text.replace(/[\\%_]/g, '\\$&').toLowerCase()}%`

export function reviewApprovalHandlers(deps: AppDeps, env: () => ReviewEnv): Handlers<typeof REVIEW_APPROVAL_ROUTES> {
  const MANAGE = { action: 'git.installation.manage', orgFrom: 'params.orgId', transaction: 'authz-only' } as const

  /** Takes back what stands, and looks once more at each pull request. */
  const queue = async (tx: OrgTx, of: ReadonlyArray<{ repositoryId: string; prNumber: number }>): Promise<void> => {
    for (const { repositoryId, prNumber } of of) await enqueueApproval(tx, repositoryId, prNumber, deps.now(), { always: true, at: new Date(deps.now()) })
  }

  /** A rule that watches, or watches again, looks at what is open already. */
  const lookAtOpen = async (tx: OrgTx, repositoryId: string): Promise<void> => {
    const rows = await tx.named('review.approval_first')<{ prNumber: number }>`
      select r.pr_number as "prNumber" from pull_request_reviews r left join pull_requests p on p.org_id = r.org_id and p.repository_id = r.repository_id and p.number = r.pr_number
      where r.org_id = ${tx.orgId} and r.repository_id = ${repositoryId} and r.created_at > ${new Date(deps.now() - FIRST_LOOK_DAYS * DAY_MS)} and p.closed_at is null group by r.pr_number order by max(r.created_at) desc limit ${FIRST_LOOKS}`
    for (const { prNumber } of rows) await enqueueApproval(tx, repositoryId, prNumber, deps.now())
  }

  const changedMeanwhile = (version: number) => new ApiError('conflict', 'Somebody changed this rule since you opened it.', { details: { reason: 'changed_meanwhile', version } })

  return {
    'reviews.approvals.overview': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params }) {
        const { standing } = ctx.org!
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { ids } = await numberedRepositories(deps, ctx, params.orgId, standing)
        const isPerson = ctx.principal.kind === 'user'
        return deps.db.withOrg(
          params.orgId,
          async (tx): Promise<z.input<typeof ApprovalsOverview>> => {
            const lock = await lockOf(tx)
            const rules = (await allRules(tx)).filter((r) => ids === null || ids.includes(r.repositoryId))
            const [sum] = await tx.named('review.approval_sum')<{ n: number; name: string | null }>`
              select count(*)::int as n, (select left(u.display_name, 200) from users u where u.id = ${lock.changedBy}::uuid) as name from review_approvals a join repositories r on r.org_id = a.org_id and r.id = a.repository_id
              where a.org_id = ${tx.orgId} and a.state = any(${[...VIEWS.fits]}::text[]) and ${ids === null ? tx.fragment`true` : tx.fragment`a.repository_id = any(${textArray([...ids])}::uuid[])`}`
            const manages = isPerson && memberAllows(standing, 'git.installation.manage')
            return {
              lock: { isOpen: lock.isOpen, changedBy: named(sum!.name), changedAt: lock.changedAt?.toISOString() ?? null },
              may: { openLock: isPerson && memberAllows(standing, 'review.approvals.unlock'), closeLock: manages, changeRules: manages, takeBack: isPerson && memberAllows(standing, 'workspace.create') },
              rules: await rulesJson(tx, rules.slice(0, APPROVAL_RULES_MAX), lock.isOpen, deps.now()),
              records: sum!.n,
            }
          },
          { name: 'review.approvals_overview' },
        )
      },
    },

    'reviews.approvals.lock': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        // closing it never waits for anything; opening it is for an owner who has just signed in
        if (body.isOpen) {
          if (!memberAllows(ctx.org!.standing, 'review.approvals.unlock')) throw new AuthzRefusal('review.approvals.unlock', 'role', 'forbidden')
          requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        }
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(deps.now())
            const before = await lockOf(tx, 'update')
            if (before.isOpen === body.isOpen) return { isOpen: before.isOpen }
            await putLock(tx, body.isOpen, userId, at)
            const back = body.isOpen ? { rules: 0, forgotten: [] } : await stopApproving(tx, userId, at)
            const taken = body.isOpen ? [] : await markTaking(tx, 'locked', 'all', at)
            await queue(tx, taken)
            for (const { repositoryId, prNumber } of back.forgotten) await enqueueApproval(tx, repositoryId, prNumber, deps.now())
            await deps.auditSink.record({ ...audited(ctx, tx.orgId), action: body.isOpen ? 'review.approvals_lock_opened' : 'review.approvals_lock_closed', target: { type: 'organization', id: tx.orgId }, details: body.isOpen ? {} : { rules: back.rules, approvals: taken.length } }, tx)
            return { isOpen: body.isOpen }
          },
          { userId, name: 'review.approvals_lock' },
        )
      },
    },

    'reviews.approvals.rules.create': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        const { repositoryId, ...conditions } = body
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(deps.now())
            const repository = await reviewRepository(tx, repositoryId)
            if (!repository || repository.isRemoved) throw new ApiError('not_found')
            if (!canBeReviewed(repository.provider)) throw new ApiError('conflict', 'Pull requests of this code host cannot be reviewed.', { details: { reason: 'host_not_supported' } })
            await tx.named('review.approval_rules_lock')`select pg_advisory_xact_lock(hashtextextended(${`review.approval_rules:${tx.orgId}`}, 0))`
            const rules = await allRules(tx)
            if (rules.length >= APPROVAL_RULES_MAX) throw new ApiError('conflict', `An organisation has ${APPROVAL_RULES_MAX} rules at most.`, { details: { reason: 'too_many_rules', limit: APPROVAL_RULES_MAX } })
            if (rules.some((r) => r.repositoryId === repositoryId && sameConditions(r, conditions))) throw new ApiError('conflict', 'The repository has this rule already.', { details: { reason: 'rule_exists' } })
            const id = Bun.randomUUIDv7()
            await tx.named('review.approval_rule_new')`
              insert into review_approval_rules (id, org_id, repository_id, paths, max_lines, authors, checks, max_per_day, state, watch_since, version, created_by, created_at, changed_by, changed_at)
              values (${id}, ${tx.orgId}, ${repositoryId}, ${textArray(conditions.paths)}::text[], ${conditions.maxLines}, ${textArray(conditions.authors)}::text[], ${textArray(conditions.checks)}::text[], ${conditions.maxPerDay}, 'watch', ${at}, 1, ${userId}, ${at}, ${userId}, ${at})`
            await deps.auditSink.record({ ...audited(ctx, tx.orgId), action: 'review.approval_rule_created', target: ruleTarget(id), details: { repository_id: repositoryId, ...conditionDetails(conditions) } }, tx)
            await lookAtOpen(tx, repositoryId)
            return (await rulesJson(tx, [(await readRule(tx, id))!], (await lockOf(tx)).isOpen, deps.now()))[0]!
          },
          { userId, name: 'review.approval_rule_new' },
        )
      },
    },

    'reviews.approvals.rules.update': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, body }) {
        const userId = signedIn(ctx)
        const { version, state: asked, ...said } = body
        // off, or back to watching, is always possible at once
        if (asked === 'approve' || Object.keys(said).length > 0) requireRecentAuth(ctx, RECENT_AUTH_SECONDS)
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(deps.now())
            const lock = await lockOf(tx, 'share')
            const before = await readRule(tx, params.ruleId, { lock: true })
            if (!before) throw new ApiError('not_found')
            const next: ApprovalConditions = { ...conditionsOf(before), ...said }
            const isNew = !sameConditions(before, next)
            // new conditions watch first; somebody who turned it off keeps it off
            const state = isNew ? ((asked ?? before.state) === 'off' ? 'off' : 'watch') : (asked ?? before.state)
            const json = async () => (await rulesJson(tx, [(await readRule(tx, before.id))!], lock.isOpen, deps.now()))[0]!
            if (!isNew && state === before.state) return json()
            if (version !== before.version) throw changedMeanwhile(before.version)
            if (isNew && (await allRules(tx)).some((r) => r.id !== before.id && r.repositoryId === before.repositoryId && sameConditions(r, next))) throw new ApiError('conflict', 'The repository has this rule already.', { details: { reason: 'rule_exists' } })
            if (state === 'approve') {
              if (before.state === 'off') throw new ApiError('conflict', 'A rule that is off watches first.', { details: { reason: 'still_watching' } })
              if (!lock.isOpen) throw new ApiError('conflict', 'Agents never approve here until an owner opens the lock.', { details: { reason: 'locked' } })
              if (at.getTime() < approvesFrom(before.watchSince).getTime()) throw new ApiError('conflict', 'A rule watches for 14 days before it approves.', { details: { reason: 'still_watching', approvesFrom: approvesFrom(before.watchSince).toISOString() } })
            }
            const isWatchedAgain = state !== 'approve' && (isNew || state === 'watch')
            await setRule(tx, before, { conditions: next, state, watchSince: isWatchedAgain ? at : before.watchSince, approveSince: state === 'approve' ? at : null }, userId, at)
            const why: ApprovalWhy = isNew ? 'rule_changed' : 'rule_off'
            const taken = state === 'approve' ? [] : await markTaking(tx, why, { ruleId: before.id }, at)
            if (state !== 'approve') await forgetOpenJudgements(tx, before.id)
            await queue(tx, taken)
            await deps.auditSink.record({
              ...audited(ctx, tx.orgId), action: 'review.approval_rule_changed', target: ruleTarget(before.id),
              details: { repository_id: before.repositoryId, state, old_state: before.state, conditions_changed: isNew, ...conditionDetails(next), approvals: taken.length },
            }, tx)
            if (state !== 'off') await lookAtOpen(tx, before.repositoryId)
            return json()
          },
          { userId, name: 'review.approval_rule' },
        )
      },
    },

    'reviews.approvals.rules.delete': {
      authz: MANAGE,
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params, query }) {
        const userId = signedIn(ctx)
        await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(deps.now())
            const before = await readRule(tx, params.ruleId, { lock: true })
            if (!before) throw new ApiError('not_found')
            if (query.version !== before.version) throw changedMeanwhile(before.version)
            const taken = await markTaking(tx, 'rule_off', { ruleId: before.id }, at)
            await forgetOpenJudgements(tx, before.id)
            await tx.named('review.approval_rule_gone')`delete from review_approval_rules where org_id = ${tx.orgId} and id = ${before.id}`
            await queue(tx, taken)
            await deps.auditSink.record({ ...audited(ctx, tx.orgId), action: 'review.approval_rule_deleted', target: ruleTarget(before.id), details: { repository_id: before.repositoryId, old_state: before.state, approvals: taken.length } }, tx)
          },
          { userId, name: 'review.approval_rule_gone' },
        )
        return undefined
      },
    },

    'reviews.approvals.records': {
      authz: { action: 'repo.list', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        const { standing } = ctx.org!
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { ids } = await numberedRepositories(deps, ctx, params.orgId, standing)
        const mayTakeBack = ctx.principal.kind === 'user' && memberAllows(standing, 'workspace.create')
        const after = query.cursor === undefined ? null : decodeCursor(query.cursor)
        const number = query.query && /^#?\d{1,9}$/.test(query.query) ? Number(query.query.replace('#', '')) : null
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const where = tx.fragment`a.org_id = ${tx.orgId} and a.state = any(${[...VIEWS[query.view]]}::text[])
              and ${ids === null ? tx.fragment`true` : tx.fragment`a.repository_id = any(${textArray([...ids])}::uuid[])`} and ${query.ruleId === undefined ? tx.fragment`true` : tx.fragment`a.rule_id = ${query.ruleId}`}
              and ${query.repositoryId === undefined ? tx.fragment`true` : tx.fragment`a.repository_id = ${query.repositoryId}`} and ${query.number === undefined ? tx.fragment`true` : tx.fragment`a.pr_number = ${query.number}`}
              and ${query.query === undefined ? tx.fragment`true` : tx.fragment`(a.pr_number = ${number}::int or lower(r.full_name) like ${likeOf(query.query)} or lower(p.title) like ${likeOf(query.query)})`}`
            const rows = await tx.named('review.approval_records')<RecordRow>`
              select ${recordColumns(tx)} from ${RECORDS(tx)} where ${where} and ${after === null ? tx.fragment`true` : tx.fragment`(a.created_at, a.id) < (to_timestamp(${after.us}::numeric / 1000000), ${after.id}::uuid)`}
              order by a.created_at desc, a.id desc limit ${query.limit + 1}`
            const [sum] = await tx.named('review.approval_records_sum')<{ n: number }>`select count(*)::int as n from ${RECORDS(tx)} where ${where}`
            const shown = rows.slice(0, query.limit)
            const last = shown.at(-1)
            return { records: shown.map((r) => recordJson(r, mayTakeBack)), nextCursor: rows.length > query.limit && last ? encodeCursor(last.us, last.id) : null, total: sum!.n }
          },
          { name: 'review.approval_records' },
        )
      },
    },

    'reviews.approvals.takeBack': {
      authz: { action: 'workspace.create', orgFrom: 'params.orgId', transaction: 'authz-only' },
      rateLimit: WRITES,
      audit: { none: OWN_AUDIT },
      async handle(ctx, { params }) {
        const userId = signedIn(ctx)
        const found = await deps.db.withOrg(params.orgId, (tx) => readApproval(tx, params.approvalId), { userId, name: 'review.approval' })
        if (!found) throw new ApiError('not_found')
        await readableRepository(deps, ctx, params.orgId, { repositoryId: found.repositoryId })
        return deps.db.withOrg(
          params.orgId,
          async (tx) => {
            const at = new Date(env().now())
            const now = await readApproval(tx, params.approvalId, { lock: true })
            if (!now) throw new ApiError('not_found')
            // two people pressed at the same moment, or it is on its way out for another reason: the same is wanted
            if (!isTakeable(now) && now.state !== 'taking') throw new ApiError('conflict', 'This approval does not stand any more.', { details: { reason: 'not_standing', state: now.state } })
            if (now.takenBy === null && now.decided === null) {
              await tx.named('review.approval_take')`
                update review_approvals set state = 'taking', why = 'taken_back', about = null, taken_by = ${userId}, decided = 'differed', decided_how = 'taken_back', decided_at = ${at}, changed_at = ${at} where org_id = ${tx.orgId} and id = ${now.id}`
              await deps.auditSink.record({ ...audited(ctx, tx.orgId), action: 'review.approval_taken_back', target: { type: 'review_approval', id: now.id }, details: { repository_id: now.repositoryId, pr_number: now.prNumber, commit: now.headSha } }, tx)
              await queue(tx, [now])
            }
            const [row] = await tx.named('review.approval_record')<RecordRow>`select ${recordColumns(tx)} from ${RECORDS(tx)} where a.org_id = ${tx.orgId} and a.id = ${now.id}`
            return recordJson(row!, true)
          },
          { userId, name: 'review.approval_take' },
        )
      },
    },
  }
}
