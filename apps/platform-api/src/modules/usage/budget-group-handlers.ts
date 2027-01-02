/**
 * The routes of the budgets of groups, of the report, and of asking for more (CTL-2; schemas: `@nexgile/platform-client` schemas/budget-groups.ts and
 * budget-asks.ts; what they do: group-budgets.ts, spend-report.ts, asks.ts), behind `cloud.person_budgets`. Limits are for each person.
 *
 * GET    /api/v1/orgs/:orgId/budgets/groups                      budgets.groups          usage.read     60 a minute
 * GET    /api/v1/orgs/:orgId/budgets/groups/find                 budgets.groups.find     budget.manage 120 a minute
 * POST   /api/v1/orgs/:orgId/budgets/groups                      budgets.groups.create   budget.manage  60 a minute
 * PATCH  /api/v1/orgs/:orgId/budgets/groups/:budgetId            budgets.groups.update   budget.manage  60 a minute
 * DELETE /api/v1/orgs/:orgId/budgets/groups/:budgetId            budgets.groups.delete   budget.manage  60 a minute
 * GET    /api/v1/orgs/:orgId/budgets/several                     budgets.several         usage.read     60 a minute
 * PUT    /api/v1/orgs/:orgId/budgets/several/:userId             budgets.several.choose  budget.manage  60 a minute
 * GET    /api/v1/orgs/:orgId/budgets/looked-after                budgets.lookedAfter     org.read       60 a minute (one's own)
 * GET    /api/v1/orgs/:orgId/budgets/report                      budgets.report          usage.read     60 a minute
 * GET    /api/v1/orgs/:orgId/budgets/report.csv                  budgets.report.csv      usage.read     20 a minute
 * GET    /api/v1/orgs/:orgId/budgets/mine/asks                   budgets.asks            org.read      120 a minute (one's own)
 * POST   /api/v1/orgs/:orgId/budgets/requests                    budgets.ask             org.read       20 a minute (for oneself)
 * DELETE /api/v1/orgs/:orgId/budgets/requests/:requestId         budgets.ask.back        org.read       60 a minute (one's own)
 * GET    /api/v1/orgs/:orgId/budgets/requests                    budgets.requests        org.read      120 a minute (what one may answer)
 * POST   /api/v1/orgs/:orgId/budgets/requests/:requestId/answer  budgets.answer          org.read       60 a minute (what one may answer)
 * GET    /api/v1/orgs/:orgId/budgets/rule                        budgets.rule            usage.read     60 a minute
 * PUT    /api/v1/orgs/:orgId/budgets/rule                        budgets.rule.set        budget.manage  60 a minute
 *
 * Who may answer a request is not a right of a role alone: whoever looks after the budget of the group may too, whatever their role is (asks.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { BUDGET_GROUP_ROUTES, GROUP_BUDGET_LIMITS, memberAllows, type BUDGET_ASK_ROUTES, type ROUTES } from '@nexgile/platform-client'
import { CSV_BEGIN, csvLines, csvName } from '@nexgile/shared/audit/csv'
import { auditActor } from '../../audit/route-hook.ts'
import { isServiceToken, orgScope } from '../../authz/authorize.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import type { RateLimitRule } from '../../http/middleware/rate-limit.ts'
import { slugForFile } from '../orgs/file-name.ts'
import { answer, ask, listRequests, ownAsks, readRule, setRule, takeBack, type Answerer } from './asks.ts'
import { budgetAudit, noStore, signedIn } from './budget-handlers.ts'
import { toMicro, toUsd, type GroupBudgetRow } from './budget-rules.ts'
import { choose, findGroups, groupBudgetById, groupBudgetChanged, groupBudgetJson, kindOfGroup, listGroupBudgets, lookedAfter, peopleInSeveral } from './group-budgets.ts'
import { reportLines, monthsOf, report } from './spend-report.ts'
import { lockSpend } from './spend.ts'
import { showsPeople } from '../../studio/builders/store.ts'

type Routes = typeof ROUTES
type Ids = keyof typeof BUDGET_GROUP_ROUTES | keyof typeof BUDGET_ASK_ROUTES

const per = (limit: number): RateLimitRule => ({ key: 'user', limit, windowSeconds: 60 })
const SEES = { action: 'usage.read', orgFrom: 'params.orgId' } as const
const MANAGES = { action: 'budget.manage', orgFrom: 'params.orgId' } as const
const MEMBER = { action: 'org.read', orgFrom: 'params.orgId' } as const
const none = (what: string) => ({ none: `the handler writes ${what} in the transaction of the change` })

const numbers = (b: Pick<GroupBudgetRow, 'period' | 'amount' | 'warnPercent' | 'ownerId'>) => ({ period: b.period, amount_usd: toUsd(b.amount), warn_percent: b.warnPercent, owner_id: b.ownerId })
const invalid = (path: string, message: string): ApiError => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

export function budgetGroupHandlers(deps: AppDeps): Pick<{ [K in keyof Routes]: HandlerDef<Routes[K]> }, Ids> {
  const now = () => new Date(deps.now())
  const { budgets } = deps.usage
  const audit = budgetAudit(deps)

  /** The transaction, once what was used before the switch, and before groups, is there. */
  async function opened(ctx: RequestContext): Promise<OrgTx> {
    noStore(ctx)
    const { tx } = orgScope(ctx)
    await budgets.ready(tx)
    return tx
  }
  /** Whoever asks, about themselves. */
  async function asPerson(ctx: RequestContext): Promise<{ tx: OrgTx; userId: string; me: Answerer }> {
    const tx = await opened(ctx)
    const userId = signedIn(ctx)
    if (isServiceToken(ctx.principal)) throw new ApiError('forbidden', 'A token of the organisation belongs to nobody, so it asks for nothing and answers nobody.', { details: { reason: 'person_needed' } })
    return { tx, userId, me: { userId, manages: memberAllows(orgScope(ctx).standing, 'budget.manage') } }
  }
  const env = () => ({ now: now(), notifier: deps.notifier })

  async function current(tx: OrgTx, id: string, expectedVersion: number): Promise<GroupBudgetRow> {
    await lockSpend(tx)
    const row = await groupBudgetById(tx, id)
    if (!row) throw new ApiError('not_found')
    if (row.version !== expectedVersion) throw new ApiError('conflict', undefined, { details: { reason: 'version_conflict', currentVersion: row.version } })
    return row
  }
  /** A group has one value for each of its people for a kind of work, and one shared amount for a kind of work and a period. */
  async function refuseTwice(tx: OrgTx, b: Pick<GroupBudgetRow, 'groupId' | 'share' | 'work' | 'period'>, except: string | null): Promise<void> {
    const [same] = await tx.named('budgets.group_same')<{ id: string }>`
      select id::text as id from spend_group_budgets where org_id = ${tx.orgId} and coalesce(group_id, directory_group_id) = ${b.groupId} and share = ${b.share} and work = ${b.work}
        and (${b.share} = 'each' or period = ${b.period}) and (${except}::uuid is null or id <> ${except}::uuid)`
    if (same) throw new ApiError('conflict', undefined, { details: { reason: 'budget_exists', budgetId: same.id } })
  }
  async function mustBeMember(tx: OrgTx, userId: string | null | undefined): Promise<void> {
    if (!userId) return
    const [here] = await tx.named('budgets.group_owner_here')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${userId}`
    if (!here) throw invalid('body.ownerId', 'is no member of this organisation')
  }

  return {
    'budgets.groups': {
      authz: SEES,
      rateLimit: per(60),
      audit: null,
      handle: async (ctx, { query }) => listGroupBudgets(await opened(ctx), now(), query),
    },
    'budgets.groups.find': {
      authz: MANAGES,
      rateLimit: per(120),
      audit: null,
      handle: async (ctx, { query }) => findGroups(await opened(ctx), query.q),
    },
    'budgets.groups.create': {
      authz: MANAGES,
      rateLimit: per(60),
      audit: none('budgets.group_created'),
      async handle(ctx, { body }) {
        const tx = await opened(ctx)
        const by = signedIn(ctx)
        await lockSpend(tx)
        const kind = await kindOfGroup(tx, body.groupId)
        if (!kind) throw invalid('body.groupId', 'is no group of this organisation')
        await mustBeMember(tx, body.ownerId)
        await refuseTwice(tx, body, null)
        const [counted] = await tx.named('budgets.groups_all')<{ n: number }>`select count(*)::int as n from spend_group_budgets where org_id = ${tx.orgId}`
        if (counted!.n >= GROUP_BUDGET_LIMITS.perOrg) throw new ApiError('limit_reached', `An organisation can have at most ${GROUP_BUDGET_LIMITS.perOrg} budgets of groups. Remove one that nobody needs.`, { details: { limit: 'group_budgets', max: GROUP_BUDGET_LIMITS.perOrg } })
        const id = Bun.randomUUIDv7()
        const at = now()
        await tx.named('budgets.group_create')`
          insert into spend_group_budgets (org_id, id, group_id, directory_group_id, share, work, period, amount_microusd, warn_percent, owner_user_id, created_by, created_at, updated_by, updated_at)
          values (${tx.orgId}, ${id}, ${kind === 'made' ? body.groupId : null}::uuid, ${kind === 'directory' ? body.groupId : null}::uuid, ${body.share}, ${body.work}, ${body.period}, ${toMicro(body.amountUsd)}, ${body.warnPercent},
            ${body.ownerId}::uuid, ${by}, ${at}, ${by}, ${at})`
        await audit(ctx, tx, 'budgets.group_created', { group_id: body.groupId, share: body.share, work: body.work, period: body.period, amount_usd: body.amountUsd, warn_percent: body.warnPercent, owner_id: body.ownerId })
        await groupBudgetChanged(tx, id)
        return { budget: await groupBudgetJson(tx, id, at) }
      },
    },
    'budgets.groups.update': {
      authz: MANAGES,
      rateLimit: per(60),
      audit: none('budgets.group_updated'),
      async handle(ctx, { params, body }) {
        const tx = await opened(ctx)
        const by = signedIn(ctx)
        const was = await current(tx, params.budgetId, body.expectedVersion)
        const next = {
          ...was,
          period: body.period ?? was.period,
          amount: body.amountUsd === undefined ? was.amount : toMicro(body.amountUsd),
          warnPercent: body.warnPercent ?? was.warnPercent,
          ownerId: body.ownerId === undefined ? was.ownerId : body.ownerId,
        }
        const isCounted = next.period !== was.period || next.amount !== was.amount || next.warnPercent !== was.warnPercent
        if (isCounted || next.ownerId !== was.ownerId) {
          if (next.ownerId !== was.ownerId) await mustBeMember(tx, next.ownerId)
          if (next.period !== was.period) await refuseTwice(tx, next, was.id)
          await tx.named('budgets.group_update')`
            update spend_group_budgets set period = ${next.period}, amount_microusd = ${next.amount}, warn_percent = ${next.warnPercent}, owner_user_id = ${next.ownerId}::uuid, version = version + 1, updated_by = ${by}, updated_at = ${now()}
            where org_id = ${tx.orgId} and id = ${was.id}`
          await audit(ctx, tx, 'budgets.group_updated', { group_id: was.groupId, share: was.share, work: was.work, from: numbers(was), to: numbers(next) })
          // Somebody else who decides changes nothing of what may be spent
          if (isCounted) await groupBudgetChanged(tx, was.id)
        }
        return { budget: await groupBudgetJson(tx, was.id, now()) }
      },
    },
    'budgets.groups.delete': {
      authz: MANAGES,
      rateLimit: per(60),
      audit: none('budgets.group_deleted'),
      async handle(ctx, { params, query }) {
        const { tx } = orgScope(ctx)
        signedIn(ctx)
        const was = await current(tx, params.budgetId, query.expectedVersion)
        await tx.named('budgets.group_delete')`delete from spend_group_budgets where org_id = ${tx.orgId} and id = ${was.id}`
        await audit(ctx, tx, 'budgets.group_deleted', { group_id: was.groupId, share: was.share, work: was.work, period: was.period, amount_usd: toUsd(was.amount) })
        await groupBudgetChanged(tx, null)
        return undefined
      },
    },
    'budgets.several': {
      authz: SEES,
      rateLimit: per(60),
      audit: null,
      handle: async (ctx, { query }) => peopleInSeveral(await opened(ctx), query),
    },
    'budgets.several.choose': {
      authz: MANAGES,
      rateLimit: per(60),
      audit: none('budgets.group_chosen'),
      async handle(ctx, { params, body }) {
        const tx = await opened(ctx)
        await lockSpend(tx)
        const { person, was } = await choose(tx, params.userId, body.groupId, signedIn(ctx), now())
        if (was !== body.groupId) await audit(ctx, tx, 'budgets.group_chosen', { user_id: params.userId, from: was, to: body.groupId })
        return { person }
      },
    },
    'budgets.lookedAfter': {
      authz: MEMBER,
      rateLimit: per(60),
      audit: null,
      async handle(ctx) {
        const { tx, userId } = await asPerson(ctx)
        return lookedAfter(tx, userId, now())
      },
    },
    'budgets.report': {
      authz: SEES,
      rateLimit: per(60),
      audit: null,
      handle: async (ctx, { query }) => report(await opened(ctx), query, now()),
    },
    'budgets.report.csv': {
      // A file is a streamed answer: the decision has its own transaction, and what stands in the file another one, with its line in the audit log.
      authz: { ...SEES, transaction: 'authz-only' },
      rateLimit: per(20),
      audit: none('budgets.report_exported'),
      async handle(ctx, { params, query }) {
        noStore(ctx)
        const { actorType, actorId } = auditActor(ctx.principal)
        const { month, rows, slug } = await deps.db.withOrg(
          params.orgId,
          async (tx) => {
            await budgets.ready(tx)
            const months = await monthsOf(tx, query.month, now())
            const shown = query.by !== 'person' || (await showsPeople(tx))
            const { lines, used, before } = await reportLines(tx, query.by, months)
            const named = shown ? lines : []
            await deps.auditSink.record(
              {
                action: 'budgets.report_exported',
                orgId: tx.orgId,
                actor: { type: actorType, id: actorId },
                target: { type: 'organization', id: tx.orgId },
                outcome: 'success',
                details: { by: query.by, month: months.month, lines: named.length },
                ip: ctx.clientIp,
                userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null,
                requestId: ctx.requestId,
              },
              tx,
            )
            return {
              slug: await slugForFile(tx),
              month: months.month,
              rows: [
                [query.by, 'kind', `used_usd_${months.month}`, `used_usd_${months.before}`],
                ...named.map((l) => [csvName(l.name ?? ''), l.kind, toUsd(l.used), toUsd(l.before)]),
                ['', 'total', toUsd(used), toUsd(before)],
              ],
            }
          },
          { name: 'budgets.report_file' },
        )
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${slug}-spending-by-${query.by}-${month}.csv"`)
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: new Response(CSV_BEGIN + csvLines(rows, query.separator)).body!, contentType: 'text/csv' }
      },
    },
    'budgets.asks': {
      authz: MEMBER,
      rateLimit: per(120),
      audit: null,
      async handle(ctx) {
        const { tx, userId } = await asPerson(ctx)
        return ownAsks(tx, userId, now())
      },
    },
    'budgets.ask': {
      authz: MEMBER,
      rateLimit: per(20),
      audit: none('budgets.raise_asked, and budgets.raise_granted when the rule of the organisation says yes at once,'),
      async handle(ctx, { body }) {
        const { tx, userId } = await asPerson(ctx)
        const made = await ask(env(), tx, userId, body)
        if (made.isNew) {
          const about = aboutOf(made.ask)
          await audit(ctx, tx, 'budgets.raise_asked', { ...about, amount_usd: made.ask.amountUsd })
          if (made.ask.byRule) await audit(ctx, tx, 'budgets.raise_granted', { ...about, user_id: userId, asked_usd: made.ask.amountUsd, amount_usd: made.ask.amountUsd, by_rule: true })
        }
        return { ask: made.ask }
      },
    },
    'budgets.ask.back': {
      authz: MEMBER,
      rateLimit: per(60),
      audit: none('budgets.raise_taken_back'),
      async handle(ctx, { params }) {
        const { tx, userId } = await asPerson(ctx)
        const r = await takeBack(tx, userId, params.requestId, now())
        await audit(ctx, tx, 'budgets.raise_taken_back', { request_id: params.requestId, scope: r.scope, ...(r.groupId ? { group_id: r.groupId } : {}), work: r.work, period: r.period, amount_usd: toUsd(r.amount) })
        return undefined
      },
    },
    'budgets.requests': {
      authz: MEMBER,
      rateLimit: per(120),
      audit: null,
      async handle(ctx, { query }) {
        const { tx, me } = await asPerson(ctx)
        return listRequests(tx, me, now(), query)
      },
    },
    'budgets.answer': {
      authz: MEMBER,
      rateLimit: per(60),
      audit: none('budgets.raise_granted or budgets.raise_refused'),
      async handle(ctx, { params, body }) {
        const { tx, me } = await asPerson(ctx)
        const { request, row } = await answer(env(), tx, me, params.requestId, body)
        const about = { ...aboutOf(request), user_id: row.userId, asked_usd: request.amountUsd }
        if (request.grantedUsd === null) {
          await audit(ctx, tx, 'budgets.raise_refused', about)
          return { request, stillEnded: null }
        }
        await audit(ctx, tx, 'budgets.raise_granted', { ...about, amount_usd: request.grantedUsd, by_rule: false })
        // Most people wait in a chat; a budget for everything is asked about as they would be there
        const end = await budgets.endFor(tx, { userId: row.userId, work: row.work === 'all' ? 'chat' : row.work })
        return { request, stillEnded: end?.scope ?? null }
      },
    },
    'budgets.rule': {
      authz: SEES,
      rateLimit: per(60),
      audit: null,
      handle: async (ctx) => readRule(await opened(ctx)),
    },
    'budgets.rule.set': {
      authz: MANAGES,
      rateLimit: per(60),
      audit: none('budgets.rule_changed'),
      async handle(ctx, { body }) {
        const tx = await opened(ctx)
        const { was, is } = await setRule(tx, body)
        if (was.on !== is.on || was.amountUsd !== is.amountUsd) await audit(ctx, tx, 'budgets.rule_changed', { from: { on: was.on, amount_usd: was.amountUsd }, to: { on: is.on, amount_usd: is.amountUsd } })
        return is
      },
    },
  }
}

const aboutOf = (r: { id: string; scope: 'person' | 'group' | 'organization'; group: { id: string } | null; work: GroupBudgetRow['work']; period: GroupBudgetRow['period']; until: string }) => ({
  request_id: r.id,
  scope: r.scope,
  ...(r.group ? { group_id: r.group.id } : {}),
  work: r.work,
  period: r.period,
  until: r.until,
})
