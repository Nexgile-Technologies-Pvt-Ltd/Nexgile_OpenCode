/** The routes of who builds in Studio (SEE-4, `STUDIO_BUILDERS_ROUTES`; docs/agents/who-builds.md). Every member reads the sums; lines of others by person are for Owners and Admins. */
import { STUDIO_BUILDERS_LIMITS, type STUDIO_BUILDERS_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { slugForFile } from '../../modules/orgs/file-name.ts'
import { XLSX_CONTENT_TYPE } from '../../specs/old-system-files/excel.ts'
import { runExportFileName } from '../../testing/run-csv.ts'
import { useCsv, useExcel } from '../all-runtimes/use-file.ts'
import { actorOf } from '../projects/routes.ts'
import { readBuilders } from './builders.ts'
import { buildersColumnsAsked, buildersTable } from './file.ts'
import { setShowsPeople } from './store.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const CHANGES: RateLimitRule = { key: 'user', limit: 30, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const

export function studioBuildersHandlers(deps: AppDeps): Handlers<typeof STUDIO_BUILDERS_ROUTES> {
  return {
    'studio.builders.get': {
      authz: VIEW, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        return readBuilders(tx, { query, who: standing, userId: actorOf(ctx).userId, now: deps.now(), most: STUDIO_BUILDERS_LIMITS })
      },
    },
    'studio.builders.file': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'studio.builders.exported is recorded with the days, what the file is by and the number of its lines' },
      async handle(ctx, { params, query: { as, separator, columns, ...query } }) {
        const [by, who, now] = [actorOf(ctx), ctx.org!.standing, deps.now()]
        const chosen = buildersColumnsAsked(columns)
        if (!chosen) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.columns', message: 'names a column that there is not' }] })
        const most = STUDIO_BUILDERS_LIMITS.fileLines
        const report = await deps.db.withOrg(params.orgId, async (tx) => {
          const read = await readBuilders(tx, { query, who, userId: by.userId, now, most: { lines: most, inner: most } })
          if (read.moreLines > 0 || read.lines.some(({ moreLines }) => moreLines > 0)) {
            throw new ApiError('validation_failed', `A file has at most ${most} lines. Take fewer days, or one grouping.`, { details: [{ path: 'query.then', message: `makes more than ${most} lines` }] })
          }
          const lines = read.lines.reduce((sum, line) => sum + (read.then ? line.lines.length : 1), 0)
          await deps.auditSink.record({
            orgId: tx.orgId, actor: by.audit, action: 'studio.builders.exported', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta,
            details: { from: read.days.from, to: read.days.to, by: read.by, then: read.then, as, lines },
          }, tx)
          return { ...read, slug: await slugForFile(tx) }
        }, { userId: by.userId, name: 'studio.builders.file' })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        // as with the report of the use: a file with commas and no sign for a spreadsheet is for a program
        const table = buildersTable(report, as === 'xlsx' || separator ? chosen : null)
        const name = `${report.slug} who builds ${report.days.from} ${report.days.to}`
        return as === 'xlsx'
          ? { body: useExcel(table, now), contentType: XLSX_CONTENT_TYPE, fileName: runExportFileName(name).replace(/\.csv$/, '.xlsx') }
          : { body: useCsv(table, separator), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(name) }
      },
    },
    'studio.builders.setPeople': {
      authz: { action: 'studio.runtime.manage', orgFrom: 'params.orgId' }, rateLimit: CHANGES, audit: { none: 'studio.builders.people_set is recorded when it changed' },
      async handle(ctx, { body: { shown } }) {
        const [{ tx }, by] = [orgScope(ctx), actorOf(ctx)]
        if ((await setShowsPeople(tx, shown)) !== shown) {
          await deps.auditSink.record({ orgId: tx.orgId, actor: by.audit, action: 'studio.builders.people_set', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...by.meta, details: { shown } }, tx)
        }
        return { shown }
      },
    },
  }
}
