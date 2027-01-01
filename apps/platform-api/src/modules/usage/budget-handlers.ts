/**
 * The routes of the budgets in money (CTL-1; schemas: `@nexgile/platform-client` schemas/budgets.ts; what a budget does: budgets.ts), behind `cloud.person_budgets`.
 *
 * GET    /api/v1/orgs/:orgId/budgets             budgets.list    usage.read      60 a minute per person
 * GET    /api/v1/orgs/:orgId/budgets/people      budgets.people  usage.read     120 a minute per person
 * GET    /api/v1/orgs/:orgId/budgets/mine        budgets.mine    org.read       120 a minute per person
 * GET    /api/v1/orgs/:orgId/budgets/mine/use    budgets.use     org.read       120 a minute per person (CTL-12: own-use.ts, as the next three)
 * GET    /api/v1/orgs/:orgId/budgets/mine/places budgets.places  org.read       120 a minute per person
 * GET    /api/v1/orgs/:orgId/budgets/mine/chat   budgets.chat    org.read       120 a minute per person
 * GET    /api/v1/orgs/:orgId/budgets/each        budgets.each    usage.read     120 a minute per person
 * POST   /api/v1/orgs/:orgId/budgets             budgets.create  budget.manage   60 a minute per person
 * PATCH  /api/v1/orgs/:orgId/budgets/:budgetId   budgets.update  budget.manage   60 a minute per person
 * DELETE /api/v1/orgs/:orgId/budgets/:budgetId   budgets.delete  budget.manage   60 a minute per person
 * POST   /internal/v1/runner/spend               runner.spend    a runner's session token, 600 a minute per runner
 *
 * A change holds at once, also for work that goes on: a runner asks again before its next call to a model.
 */
import type { OrgTx } from '@nexgile/db'
import type { ROUTES } from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { isServiceToken, memberIdOf, orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { cut } from '../identity/store.ts'
import { runnerPrincipal, runnerRoute } from '../runners/control-handlers.ts'
import { toMicro, toUsd, type BudgetRow, type OwnBudgetRow } from './budget-rules.ts'
import { budgetById, budgetChanged, budgetJson, listBudgets, listExceptions, ownBudgetsJson } from './budget-store.ts'
import { readBudgets } from './budgets.ts'
import { askedSpan, ownPlaces, ownUse, ownUseOfChat, useOfEach } from './own-use.ts'
import { lockSpend } from './spend.ts'

type Routes = typeof ROUTES

const LISTS: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const READS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const WRITES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
const IN_HANDLER = 'the handler writes budgets.created, budgets.updated or budgets.deleted with the amounts, in the transaction of the change'

export const noStore = (ctx: RequestContext) => ctx.responseHeaders.set('Cache-Control', 'no-store')

export function signedIn(ctx: RequestContext): string {
  const userId = memberIdOf(ctx.principal)
  if (!userId) throw new ApiError('unauthenticated')
  return userId
}

const amountUsd = (b: Pick<BudgetRow, 'amount'>): number | null => (b.amount === null ? null : toUsd(b.amount))

/** Writes what somebody did with the budgets of an organisation, in the transaction in which they did it. */
export const budgetAudit = (deps: AppDeps) =>
  async function audit<A extends Extract<AuditAction, `budgets.${string}`>>(ctx: RequestContext, tx: OrgTx, action: A, details: AuditDetailsOf<A>): Promise<void> {
    await deps.auditSink.record(
      {
        action,
        orgId: tx.orgId,
        actor: { type: 'user', id: signedIn(ctx) },
        target: { type: 'organization', id: tx.orgId },
        outcome: 'success',
        details,
        ip: ctx.clientIp,
        userAgent: cut(ctx.headers.get('user-agent'), 512),
        requestId: ctx.requestId,
      },
      tx,
    )
  }

export function budgetHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, 'budgets.list' | 'budgets.people' | 'budgets.mine' | 'budgets.use' | 'budgets.places' | 'budgets.chat' | 'budgets.each' | 'budgets.create' | 'budgets.update' | 'budgets.delete'> {
  const now = () => new Date(deps.now())
  const { budgets } = deps.usage

  const audit = budgetAudit(deps)

  /** After a change: runners hear of it, and whoever has to know that the organisation is over its new amount. */
  async function changed(tx: OrgTx, budget: Pick<BudgetRow, 'scope' | 'work'>, id: string | null): Promise<void> {
    await budgetChanged(tx, id)
    if (id && budget.scope === 'organization') await budgets.tell(tx, { userId: null, work: budget.work === 'all' ? 'other' : budget.work })
  }

  async function current(tx: OrgTx, id: string, expectedVersion: number): Promise<OwnBudgetRow> {
    await lockSpend(tx)
    const row = await budgetById(tx, id)
    if (!row) throw new ApiError('not_found')
    if (row.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: row.version } })
    return row
  }

  /** There is one budget for the same people, work and period. */
  async function refuseTwice(tx: OrgTx, b: Pick<BudgetRow, 'scope' | 'userId' | 'work' | 'period'>, except: string | null): Promise<void> {
    const [same] = await tx.named('budgets.same')<{ id: string }>`
      select id::text as id from spend_budgets where org_id = ${tx.orgId} and scope = ${b.scope} and user_id is not distinct from ${b.userId}::uuid and work = ${b.work} and period = ${b.period}
        and (${except}::uuid is null or id <> ${except}::uuid)`
    if (same) throw new ApiError('conflict', undefined, { details: { reason: 'budget_exists', budgetId: same.id } })
  }

  /** Whoever asks, about their own use and nobody else's. */
  async function asThemself(ctx: RequestContext): Promise<{ tx: OrgTx; userId: string }> {
    noStore(ctx)
    const { tx } = orgScope(ctx)
    const userId = signedIn(ctx)
    if (isServiceToken(ctx.principal)) throw new ApiError('forbidden', 'A token of the organisation belongs to nobody, so it has no use of its own.', { details: { reason: 'person_needed' } })
    await budgets.ready(tx)
    return { tx, userId }
  }

  return {
    'budgets.list': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: LISTS,
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        await budgets.ready(tx)
        return listBudgets(tx, now())
      },
    },
    'budgets.people': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        await budgets.ready(tx)
        return listExceptions(tx, now(), query)
      },
    },
    'budgets.mine': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx) {
        const { tx, userId } = await asThemself(ctx)
        return ownBudgetsJson(tx, userId, await readBudgets(tx), now())
      },
    },
    'budgets.use': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, userId } = await asThemself(ctx)
        return ownUse(tx, userId, await askedSpan(tx, query, now()), now())
      },
    },
    'budgets.places': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, userId } = await asThemself(ctx)
        return ownPlaces(tx, userId, await askedSpan(tx, query, now()), query, now())
      },
    },
    'budgets.chat': {
      authz: { action: 'org.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        const { tx, userId } = await asThemself(ctx)
        return ownUseOfChat(tx, userId, query, now())
      },
    },
    'budgets.each': {
      authz: { action: 'usage.read', orgFrom: 'params.orgId' },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        await budgets.ready(tx)
        return useOfEach(tx, await askedSpan(tx, query, now()), query)
      },
    },
    'budgets.create': {
      authz: { action: 'budget.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: IN_HANDLER },
      async handle(ctx, { body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const by = signedIn(ctx)
        await budgets.ready(tx)
        await lockSpend(tx)
        const made = { scope: body.scope, userId: body.userId ?? null, work: body.work, period: body.period }
        if (made.userId) {
          const [here] = await tx.named('budgets.person_here')`
            select 1 from memberships where org_id = ${tx.orgId} and user_id = ${made.userId}
            union all select 1 from org_guests where org_id = ${tx.orgId} and user_id = ${made.userId} and ended_at is null limit 1`
          if (!here) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.userId', message: 'is nobody of this organisation' }] })
        }
        await refuseTwice(tx, made, null)
        const id = Bun.randomUUIDv7()
        const at = now()
        await tx.named('budgets.create')`
          insert into spend_budgets (org_id, id, scope, user_id, work, period, amount_microusd, warn_percent, created_by, created_at, updated_by, updated_at)
          values (${tx.orgId}, ${id}, ${made.scope}, ${made.userId}::uuid, ${made.work}, ${made.period}, ${body.amountUsd === null ? null : toMicro(body.amountUsd)}::bigint, ${body.warnPercent}, ${by}, ${at}, ${by}, ${at})`
        await audit(ctx, tx, 'budgets.created', {
          scope: made.scope,
          work: made.work,
          period: made.period,
          amount_usd: body.amountUsd,
          warn_percent: body.warnPercent,
          ...(made.userId ? { user_id: made.userId } : {}),
        })
        await changed(tx, made, id)
        return { budget: await budgetJson(tx, id, made.scope === 'person', at) }
      },
    },
    'budgets.update': {
      authz: { action: 'budget.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: IN_HANDLER },
      async handle(ctx, { params, body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const by = signedIn(ctx)
        await budgets.ready(tx)
        const was = await current(tx, params.budgetId, body.expectedVersion)
        if (body.amountUsd === null && was.scope !== 'person') throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.amountUsd', message: 'only an exception can have no limit' }] })
        const next = {
          ...was,
          period: body.period ?? was.period,
          amount: body.amountUsd === undefined ? was.amount : body.amountUsd === null ? null : toMicro(body.amountUsd),
          warnPercent: body.warnPercent ?? was.warnPercent,
        }
        const isSame = next.period === was.period && next.amount === was.amount && next.warnPercent === was.warnPercent
        if (!isSame) {
          if (next.period !== was.period) await refuseTwice(tx, next, was.id)
          await tx.named('budgets.update')`
            update spend_budgets set period = ${next.period}, amount_microusd = ${next.amount}::bigint, warn_percent = ${next.warnPercent}, version = version + 1, updated_by = ${by}, updated_at = ${now()}
            where org_id = ${tx.orgId} and id = ${was.id}`
          await audit(ctx, tx, 'budgets.updated', {
            scope: was.scope,
            work: was.work,
            ...(was.userId ? { user_id: was.userId } : {}),
            from: { period: was.period, amount_usd: amountUsd(was), warn_percent: was.warnPercent },
            to: { period: next.period, amount_usd: amountUsd(next), warn_percent: next.warnPercent },
          })
          await changed(tx, was, was.id)
        }
        return { budget: await budgetJson(tx, was.id, was.scope === 'person', now()) }
      },
    },
    'budgets.delete': {
      authz: { action: 'budget.manage', orgFrom: 'params.orgId' },
      rateLimit: WRITES,
      audit: { none: IN_HANDLER },
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        signedIn(ctx)
        const was = await current(tx, params.budgetId, query.expectedVersion)
        await tx.named('budgets.delete')`delete from spend_budgets where org_id = ${tx.orgId} and id = ${was.id}`
        await audit(ctx, tx, 'budgets.deleted', {
          scope: was.scope,
          work: was.work,
          period: was.period,
          amount_usd: amountUsd(was),
          ...(was.userId ? { user_id: was.userId } : {}),
        })
        await changed(tx, was, null)
        return undefined
      },
    },
  }
}

/** What a runner may use up (budgets.ts, `ask`). Its organisation and workspace are those of its credential. */
export function runnerSpendHandlers(deps: AppDeps): { 'runner.spend': HandlerDef<Routes['runner.spend']> } {
  return {
    'runner.spend': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 60 },
      audit: { none: 'a runner asks before each call to a model; what was used comes as usage.ai_tokens, and what never came is written as budgets.use_not_reported' },
      async handle(ctx, { body }) {
        noStore(ctx)
        const { orgId, workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        return deps.db.withOrg(orgId, (tx) => deps.usage.budgets.ask(tx, { workspaceId, runnerInstanceId }, body.purses, body.groups === true), { name: 'runners.spend' })
      },
    },
  }
}
