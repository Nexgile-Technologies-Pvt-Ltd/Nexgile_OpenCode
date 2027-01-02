/**
 * The routes of the findings of all agents, of the report, of the view for an auditor and of who hears of findings (EVA-8, `STUDIO_ALL_FINDINGS_ROUTES`;
 * docs/agents/improve.md#all-agents), behind the switch `studio.gaps.qua`. Every member sees the page, each with what they may see. An auditor sees each finding of
 * every project without a word of it. Whoever manages the Runtimes looks after the chats and fixes what everybody hears.
 */
import type { STUDIO_ALL_FINDINGS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../../http/bind-routes.ts'
import type { RequestContext } from '../../../http/context.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { slugForFile } from '../../../modules/orgs/file-name.ts'
import { resubscribe } from '../../../notifications/handlers.ts'
import { partOfAll, runExportFileName } from '../../../testing/run-csv.ts'
import { actorOf } from '../../projects/routes.ts'
import { improveEnv } from '../routes.ts'
import { agentsOfFindings } from './agents.ts'
import { auditedFile, auditedFindings } from './audit-view.ts'
import { addChat, changeChat, deleteChat, tryChat } from './chats.ts'
import { lookAtMany } from './many.ts'
import { reportCsv, reportOf } from './report.ts'
import { fixTold, setTold, toldPage } from './told.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 60, windowSeconds: 60 }
/** Each of them makes Studio ask an address that a person typed. */
const TRIES: RateLimitRule = { key: 'user', limit: 10, windowSeconds: 60 }
const MANY: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const
const EDIT = { action: 'studio.package.edit', orgFrom: 'params.orgId' } as const
const MANAGE = { action: 'studio.runtime.manage', orgFrom: 'params.orgId' } as const
const AUDIT = { action: 'audit.read', orgFrom: 'params.orgId' } as const
const OWN_ROWS = { none: 'writes its own audit row in the transaction of the change (none when nothing changed)' } as const
const EXPORTED = { none: 'studio.findings.exported is recorded with the number of lines in the file' } as const

function asFile(ctx: RequestContext, name: string, body: string) {
  ctx.responseHeaders.set('Cache-Control', 'private, no-store')
  ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
  return { body, contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(name) }
}

export function studioAllFindingsHandlers(deps: AppDeps): Handlers<typeof STUDIO_ALL_FINDINGS_ROUTES> {
  const env = improveEnv(deps)
  const exported = (ctx: RequestContext, orgId: string, what: 'report' | 'audit', lines: number, tx: Parameters<typeof deps.auditSink.record>[1]) => {
    const by = actorOf(ctx)
    return deps.auditSink.record({ orgId, actor: by.audit, action: 'studio.findings.exported', target: { type: 'organization', id: orgId }, outcome: 'success', ...by.meta, details: { what, lines } }, tx)
  }
  const today = (): string => new Date(deps.now()).toISOString().slice(0, 10)
  return {
    'studio.findings.agents': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => agentsOfFindings(env, orgScope(ctx).tx, actorOf(ctx).userId, query) },
    'studio.findings.lookAtMany': {
      authz: EDIT, rateLimit: MANY, audit: OWN_ROWS,
      handle(ctx, { params, body }) {
        const { tx, standing } = orgScope(ctx)
        return lookAtMany(env, tx, actorOf(ctx), standing, params.limitId, body)
      },
    },
    'studio.findings.report': { authz: VIEW, rateLimit: READS, audit: null, handle: (ctx, { query }) => reportOf(env, orgScope(ctx).tx, query) },
    'studio.findings.reportFile': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: EXPORTED,
      async handle(ctx, { params, query: { separator, ...query } }) {
        const report = await deps.db.withOrg(params.orgId, async (tx) => {
          const read = await reportOf(env, tx, query)
          await exported(ctx, params.orgId, 'report', read.months.length, tx)
          return { ...read, slug: await slugForFile(tx) }
        }, { userId: actorOf(ctx).userId, name: 'studio.findings.report_file' })
        return asFile(ctx, `${report.slug} findings ${report.from} ${report.to}`, reportCsv(report, separator))
      },
    },
    'studio.findings.audit': { authz: AUDIT, rateLimit: READS, audit: null, handle: (ctx, { query }) => auditedFindings(orgScope(ctx).tx, query) },
    'studio.findings.auditFile': {
      authz: { ...AUDIT, transaction: 'authz-only' }, rateLimit: FILES, audit: EXPORTED,
      async handle(ctx, { params, query: { separator, timeZone, ...query } }) {
        const { body, lines, all, slug } = await deps.db.withOrg(params.orgId, async (tx) => {
          const file = await auditedFile(tx, query, { separator, timeZone })
          await exported(ctx, params.orgId, 'audit', file.lines, tx)
          return { ...file, slug: await slugForFile(tx) }
        }, { userId: actorOf(ctx).userId, name: 'studio.findings.audit_file' })
        return asFile(ctx, `${slug} findings audit ${today()}${partOfAll(lines, all)}`, body)
      },
    },
    'studio.findings.told': {
      authz: VIEW, rateLimit: READS, audit: null,
      handle(ctx) {
        const { tx, standing } = orgScope(ctx)
        return toldPage(tx, actorOf(ctx).userId, standing)
      },
    },
    'studio.findings.setTold': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: CHANGES, audit: { none: 'notification.preferences_changed is written in the transaction of the change (none when nothing changed)' },
      async handle(ctx, { params, body }) {
        const by = actorOf(ctx)
        const { told, isEmailOn } = await deps.db.withOrg(params.orgId, (tx) => setTold(env, tx, by, ctx.org!.standing, body), { userId: by.userId, name: 'studio.findings.set_told' })
        if (isEmailOn) await resubscribe(deps, by.userId)
        return told
      },
    },
    'studio.findings.fixTold': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      handle(ctx, { body }) {
        const { tx, standing } = orgScope(ctx)
        return fixTold(env, tx, actorOf(ctx), standing, body)
      },
    },
    'studio.findings.addChat': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { body }) => addChat(env, orgScope(ctx).tx, actorOf(ctx), body) },
    'studio.findings.changeChat': { authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS, handle: (ctx, { params, body }) => changeChat(env, orgScope(ctx).tx, actorOf(ctx), params.chatId, body) },
    'studio.findings.deleteChat': {
      authz: MANAGE, rateLimit: CHANGES, audit: OWN_ROWS,
      async handle(ctx, { params }) {
        await deleteChat(env, orgScope(ctx).tx, actorOf(ctx), params.chatId)
        return undefined
      },
    },
    'studio.findings.tryChat': {
      authz: { ...MANAGE, transaction: 'authz-only' }, rateLimit: TRIES, audit: { none: 'sends one message that says that nothing is wrong, and changes no setting' },
      handle: (ctx, { params }) => tryChat({ ...env, db: deps.db, publicUrl: deps.config.publicUrl }, params.orgId, actorOf(ctx).userId, params.chatId),
    },
  }
}
