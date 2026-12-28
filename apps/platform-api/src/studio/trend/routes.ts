/**
 * The routes of the trend over all test reports of a project (QUA-6, `STUDIO_TREND_ROUTES`; docs/agents/test-report.md), behind the switch
 * `studio.gaps.qua`. Whoever sees the project reads them, and saves them as a file.
 */
import type { STUDIO_TREND_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { studioEnv } from '../env.ts'
import { actorOf } from '../projects/routes.ts'
import { trendFile, trendOf, trendReport } from './service.ts'

/** The first of them reads the reports of before. */
const LOOKS: RateLimitRule = { key: 'user', limit: 120, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }

const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const

export function studioTrendHandlers(deps: AppDeps): Handlers<typeof STUDIO_TREND_ROUTES> {
  const env = studioEnv(deps)
  return {
    'studio.testReports.list': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => trendOf(orgScope(ctx).tx, params.projectId) },
    'studio.testReports.get': { authz: VIEW, rateLimit: LOOKS, audit: null, handle: (ctx, { params }) => trendReport(env, orgScope(ctx).tx, params.projectId, params.reportId) },
    'studio.testReports.file': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'writes its own studio.test_reports.exported audit row, with the number of reports in the file' },
      async handle(ctx, { params, query }) {
        const by = actorOf(ctx)
        const make = () => deps.db.withOrg(params.orgId, (tx) => trendFile(env, tx, by, params.projectId, query.format), { userId: by.userId, name: 'studio.testReports.file' })
        const { title, content } = await deps.packagePlaces.hold({ orgId: params.orgId, userId: by.userId, signal: ctx.signal }, make)
        const name = runExportFileName(`test reports ${title}`)
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return query.format === 'csv'
          ? { body: content, contentType: 'text/csv; charset=utf-8', fileName: name }
          : { body: content, contentType: 'application/json; charset=utf-8', fileName: name.replace(/\.csv$/, '.json') }
      },
    },
  }
}
