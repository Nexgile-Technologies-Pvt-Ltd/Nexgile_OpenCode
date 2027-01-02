/**
 * The routes of the numbers that show whether it helps (CTL-11; schemas: `@nexgile/platform-client` schemas/benefit.ts; what they give: report.ts), behind
 * `cloud.adoption_numbers`. Limits are for each person.
 *
 * GET    /api/v1/orgs/:orgId/benefit                benefit.get            usage.read   60 a minute
 * GET    /api/v1/orgs/:orgId/benefit/lines          benefit.lines          usage.read  120 a minute
 * GET    /api/v1/orgs/:orgId/benefit/lines.csv      benefit.lines.csv      usage.read   20 a minute
 * PUT    /api/v1/orgs/:orgId/benefit/settings       benefit.settings.set   org.update   60 a minute
 * POST   /api/v1/orgs/:orgId/benefit/count          benefit.count          org.update    6 an hour (it asks the Git hosts)
 * GET    /api/v1/orgs/:orgId/benefit/people-shown   benefit.peopleShown    org.read    120 a minute
 */
import type { OrgTx } from '@nexgile/db'
import type { BENEFIT_ROUTES, BenefitSettings, ROUTES } from '@nexgile/platform-client'
import { CSV_BEGIN, csvLines } from '@nexgile/shared/audit/csv'
import type { AuditAction, AuditDetailsOf } from '../audit/catalogue.ts'
import { auditActor } from '../audit/route-hook.ts'
import { orgScope } from '../authz/authorize.ts'
import type { HandlerDef } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import type { RateLimitRule } from '../http/middleware/rate-limit.ts'
import { noStore, signedIn } from '../modules/usage/budget-handlers.ts'
import { slugForFile } from '../modules/orgs/file-name.ts'
import { dayText, localDayOf } from '../modules/usage/local-days.ts'
import { spendTimeZone } from '../modules/usage/budgets.ts'
import { showsPeople } from '../studio/builders/store.ts'
import { benefitEnv, type BenefitEnv } from './env.ts'
import { AGAIN_MS, orderCount } from './jobs.ts'
import { askedFor, fileRows, lines, linesPage, report } from './report.ts'
import { askCount, changeSettings } from './settings.ts'
import { readOrg } from './store.ts'

type Routes = typeof ROUTES

const per = (limit: number, windowSeconds = 60): RateLimitRule => ({ key: 'user', limit, windowSeconds })
const SEES = { action: 'usage.read', orgFrom: 'params.orgId' } as const
const CHANGES = { action: 'org.update', orgFrom: 'params.orgId' } as const
const none = (what: string) => ({ none: `the handler writes ${what} in its transaction` })
const said = (s: BenefitSettings) => ({ request_minutes: s.requestMinutes, look_minutes: s.lookMinutes, people_shown: s.peopleShown })
const MEMBER = { action: 'org.read', orgFrom: 'params.orgId' } as const

export function benefitHandlers(deps: AppDeps, env: BenefitEnv = benefitEnv(deps)): { [Id in keyof typeof BENEFIT_ROUTES]: HandlerDef<Routes[Id]> } {
  const now = () => new Date(deps.now())
  async function audit<A extends Extract<AuditAction, `benefit.${string}`>>(ctx: RequestContext, tx: OrgTx, action: A, details: AuditDetailsOf<A>): Promise<void> {
    const { actorType, actorId } = auditActor(ctx.principal)
    await deps.auditSink.record(
      {
        action, orgId: tx.orgId, actor: { type: actorType, id: actorId }, target: { type: 'organization', id: tx.orgId }, outcome: 'success', details,
        ip: ctx.clientIp, userAgent: ctx.headers.get('user-agent')?.slice(0, 512) ?? null, requestId: ctx.requestId,
      },
      tx,
    )
  }
  return {
    'benefit.get': {
      authz: SEES,
      rateLimit: per(60),
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        return report(orgScope(ctx).tx, query, now())
      },
    },
    'benefit.lines': {
      authz: SEES,
      rateLimit: per(120),
      audit: null,
      async handle(ctx, { query }) {
        noStore(ctx)
        return linesPage(orgScope(ctx).tx, query, now())
      },
    },
    'benefit.lines.csv': {
      // A file is a streamed answer: the decision has its own transaction, and what stands in the file another one, with its line in the audit log.
      authz: { ...SEES, transaction: 'authz-only' },
      rateLimit: per(20),
      audit: none('benefit.exported'),
      async handle(ctx, { params, query }) {
        noStore(ctx)
        const { by, separator, ...filters } = query
        const { from, to, rows, slug } = await deps.db.withOrg(params.orgId, async (tx) => {
          const asked = await askedFor(tx, filters, now())
          const found = await lines(tx, by, asked)
          await audit(ctx, tx, 'benefit.exported', { by, from: asked.from, to: asked.to, lines: found.lines.length })
          return { from: asked.from, to: asked.to, rows: fileRows(by, found.lines), slug: await slugForFile(tx) }
        }, { name: 'benefit.file' })
        ctx.responseHeaders.set('Content-Disposition', `attachment; filename="${slug}-benefit-by-${by}-${from}-to-${to}.csv"`)
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: new Response(CSV_BEGIN + csvLines(rows, separator)).body!, contentType: 'text/csv' }
      },
    },
    'benefit.settings.set': {
      authz: CHANGES,
      rateLimit: per(60),
      audit: none('benefit.settings_changed'),
      async handle(ctx, { body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        // Where nobody is shown what single people do, no list of them can be switched on here either
        if (body.peopleShown && !(await readOrg(tx)).peopleShown && !(await showsPeople(tx))) throw new ApiError('conflict', 'This organisation shows nobody what single people do. Settings, Members changes that.', { details: { reason: 'people_not_shown' } })
        const { before, after } = await changeSettings(tx, { notifier: deps.notifier, now: now(), userId: signedIn(ctx) }, body)
        if (after.version !== before.version) await audit(ctx, tx, 'benefit.settings_changed', { from: said(before), to: said(after) })
        return { settings: after }
      },
    },
    'benefit.count': {
      authz: CHANGES,
      rateLimit: per(6, 3_600),
      audit: none('benefit.count_asked'),
      async handle(ctx, { body }) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const at = now()
        const month = dayText(localDayOf(at, await spendTimeZone(tx))).slice(0, 7)
        if (body.from > month) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.from', message: 'is not here yet' }] })
        await askCount(tx, `${body.from}-01`, at)
        await orderCount(env, tx.orgId, { key: `asked:${at.getTime()}:${Math.floor(at.getTime() / AGAIN_MS)}`, at }, tx)
        await audit(ctx, tx, 'benefit.count_asked', { from: body.from })
        return { isCounting: true as const }
      },
    },
    'benefit.peopleShown': {
      authz: MEMBER,
      rateLimit: per(120),
      audit: null,
      async handle(ctx) {
        noStore(ctx)
        const { tx } = orgScope(ctx)
        const { peopleShown, peopleShownAt } = await readOrg(tx)
        const isShown = peopleShown && (await showsPeople(tx))
        return { isShown, since: isShown ? (peopleShownAt?.toISOString() ?? null) : null }
      },
    },
  }
}
