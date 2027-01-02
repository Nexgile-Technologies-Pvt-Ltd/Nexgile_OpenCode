/** The routes of the page over all Runtimes (OBS-5, `STUDIO_ALL_RUNTIMES_ROUTES`; docs/agents/all-runtimes.md). Every member reads it, each with what they may see. */
import { STUDIO_USE_LIMITS,  type STUDIO_ALL_RUNTIMES_ROUTES, type STUDIO_USE_ROUTES } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import { orgScope } from '../../authz/authorize.ts'
import { type Who } from '../../authz/own-roles.ts'
import type { Handlers, RateLimitRule } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { slugForFile } from '../../modules/orgs/file-name.ts'
import { XLSX_CONTENT_TYPE } from '../../specs/old-system-files/excel.ts'
import { partOfAll, runExportFileName } from '../../testing/run-csv.ts'
import { actorOf } from '../projects/routes.ts'
import { hiddenFor } from '../runtimes/routes.ts'
import { allRuntimesCsv } from './csv.ts'
import { readAllRuntimes, type Range } from './overview.ts'
import { columnsAsked, useCsv, useExcel, useTable } from './use-file.ts'
import { readUse } from './use.ts'

const READS: RateLimitRule = { key: 'user', limit: 240, windowSeconds: 60 }
const FILES: RateLimitRule = { key: 'user', limit: 20, windowSeconds: 60 }
const VIEW = { action: 'studio.project.view', orgFrom: 'params.orgId' } as const

/** One answer reads files of agents for a part of a second only. A file for a spreadsheet and an email wait for the rest, but not for ever. */
const ROUNDS = 40

/** The page with every agent in it, as this person may see it. */
export async function wholePage(tx: OrgTx, who: Who, range: Range) {
  const hidden = await hiddenFor(tx, who)
  let page = await readAllRuntimes(tx, hidden, range)
  for (let round = 1; page.reading > 0 && round < ROUNDS; round++) page = await readAllRuntimes(tx, hidden, range)
  return page
}

export function studioAllRuntimesHandlers(deps: AppDeps): Handlers<typeof STUDIO_ALL_RUNTIMES_ROUTES> {
  return {
    'studio.allRuntimes.get': {
      authz: VIEW, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        return readAllRuntimes(tx, await hiddenFor(tx, standing), { days: query.days, now: deps.now() })
      },
    },
    'studio.allRuntimes.csv': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'studio.all_runtimes.exported is recorded with the number of lines in the file' },
      async handle(ctx, { params, query }) {
        const [by, who, now] = [actorOf(ctx), ctx.org!.standing, deps.now()]
        const page = await deps.db.withOrg(params.orgId, async (tx) => {
          const read = await wholePage(tx, who, { days: query.days, now })
          await deps.auditSink.record({
            orgId: tx.orgId, actor: by.audit, action: 'studio.all_runtimes.exported', target: { type: 'studio_all_runtimes', id: tx.orgId }, outcome: 'success', ...by.meta, details: { days: query.days, lines: read.lines.length },
          }, tx)
          return { ...read, slug: await slugForFile(tx) }
        }, { userId: by.userId, name: 'studio.all_runtimes.csv' })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        return { body: allRuntimesCsv(page, query), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(`${page.slug} runtimes ${page.from} ${page.to}${partOfAll(page.lines.length, page.lines.length + page.moreLines)}`) }
      },
    },
  }
}

/** The reports of the use for any days (SEE-4, `STUDIO_USE_ROUTES`). */
export function studioUseHandlers(deps: AppDeps): Handlers<typeof STUDIO_USE_ROUTES> {
  return {
    'studio.allRuntimes.use': {
      authz: VIEW, rateLimit: READS, audit: null,
      async handle(ctx, { query }) {
        const { tx, standing } = orgScope(ctx)
        return readUse(tx, { query, who: standing, now: deps.now(), most: STUDIO_USE_LIMITS })
      },
    },
    'studio.allRuntimes.useFile': {
      authz: { ...VIEW, transaction: 'authz-only' }, rateLimit: FILES, audit: { none: 'studio.use.exported is recorded with the days, what the file is by and the number of its lines' },
      async handle(ctx, { params, query: { as, separator, columns, ...query } }) {
        const [by, who, now] = [actorOf(ctx), ctx.org!.standing, deps.now()]
        const chosen = columnsAsked(columns)
        if (!chosen) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.columns', message: 'names a column that there is not' }] })
        const most = STUDIO_USE_LIMITS.fileLines
        const report = await deps.db.withOrg(params.orgId, async (tx) => {
          const read = await readUse(tx, { query, who, now, most: { lines: most, inner: most } })
          if (read.moreLines > 0 || read.lines.some(({ moreLines }) => moreLines > 0)) {
            throw new ApiError('validation_failed', `A file has at most ${most} lines. Take fewer days, or one grouping.`, { details: [{ path: 'query.then', message: `makes more than ${most} lines` }] })
          }
          const lines = read.lines.reduce((sum, line) => sum + (read.then ? line.lines.length : 1), 0)
          await deps.auditSink.record({
            orgId: tx.orgId, actor: by.audit, action: 'studio.use.exported', target: { type: 'studio_all_runtimes', id: tx.orgId }, outcome: 'success', ...by.meta,
            details: { from: read.days.from, to: read.days.to, by: read.by, then: read.then, as, lines },
          }, tx)
          return { ...read, slug: await slugForFile(tx) }
        }, { userId: by.userId, name: 'studio.all_runtimes.use_file' })
        ctx.responseHeaders.set('Cache-Control', 'private, no-store')
        ctx.responseHeaders.set('X-Content-Type-Options', 'nosniff')
        // a workbook is read by people; a file with commas and no sign for a spreadsheet by a program
        const table = useTable(report, as === 'xlsx' || separator ? chosen : null)
        const name = `${report.slug} use ${report.days.from} ${report.days.to}`
        return as === 'xlsx'
          ? { body: useExcel(table, now), contentType: XLSX_CONTENT_TYPE, fileName: runExportFileName(name).replace(/\.csv$/, '.xlsx') }
          : { body: useCsv(table, separator), contentType: 'text/csv; charset=utf-8', fileName: runExportFileName(name) }
      },
    },
  }
}
