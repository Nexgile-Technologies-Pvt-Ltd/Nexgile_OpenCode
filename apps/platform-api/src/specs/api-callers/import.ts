/**
 * The import of a log (IMP-4): the file is read and matched with the contract before a transaction is open, and only pairs of a
 * route and a caller are kept, each with a number and a day. A look at the file (`check`) keeps nothing.
 */
import { API_CALLER_LIMITS, API_LOG_REQUIRED, type ApiLogImport, type ImportApiLogQuery } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { eventActor, recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import type { ContractsEnv } from '../contracts/compare.ts'
import type { SpecsChangeActor } from '../store.ts'
import { readTable } from '../table-text/thread.ts'
import { ApiLogRefused, logColumns, personalColumns, type LogTable } from './log-file.ts'
import { readLogRows } from './log-rows.ts'
import { apiSurfaces, routesOf } from './question.ts'
import { deleteLogs, findApi, holdApi, insertLog, logsOf, replacedLogs } from './store.ts'

const L = API_CALLER_LIMITS
const NO_COUNTS = { rows: 0, matched: 0, unmatched: 0, leftOut: 0, routes: 0, callers: 0 }

export interface ApiLogEnv {
  contracts: ContractsEnv
  events: SpecsEventContext
  now: () => number
}

const cut = (text: string, max: number) => Array.from(text.replace(/[\s\p{Cc}]+/gu, ' ').trim()).slice(0, max).join('')

function fileJson(table: LogTable, personal: ReadonlySet<string>): ApiLogImport['file'] {
  return {
    sheets: table.sheets.map((s) => ({ ...s, name: cut(s.name, 200) })),
    rows: table.rows.length,
    columns: table.columns.map((name, at) => {
      const values = table.rows.map((r) => r.cells[at]!).filter((v) => v.trim() !== '')
      return { name, filled: values.length, samples: personal.has(name) ? [] : [...new Set(values.map((v) => cut(v, L.sampleChars)))].slice(0, L.sampleCells) }
    }),
  }
}

/** The days that the person says the log covers. */
function periodOf(query: ImportApiLogQuery, today: string): { from: string; to: string } {
  const { from, to } = query
  if (from === undefined || to === undefined) throw new ApiLogRefused('period_missing')
  if (from > to) throw new ApiLogRefused('period_backwards')
  if (to > today) throw new ApiLogRefused('period_future')
  return { from, to }
}

export async function importLog(env: ApiLogEnv, orgId: string, actor: SpecsChangeActor, documentId: string, bytes: Uint8Array, query: ImportApiLogQuery): Promise<{ projectId: string; answer: ApiLogImport }> {
  const isCheck = query.check === 'true'
  const table = await readTable('apiLog', bytes, query.sheet)
  const { route, method, caller, calls, lastSeen } = query
  const columns = logColumns(table, { route, method, caller, calls, lastSeen })
  const personal = personalColumns(table, columns)
  const missing = API_LOG_REQUIRED.filter((c) => columns[c] === undefined)
  // the file of somebody who only looks is refused by the page: it says which columns to take out
  if (!isCheck && personal.length > 0) throw new ApiLogRefused('personal_data', { columns: personal.map((p) => p.column) })
  if (!isCheck && missing.length > 0) throw new ApiLogRefused('column_missing', { columns: missing })
  if (!isCheck && query.name === undefined) throw new ApiLogRefused('name_missing')
  // a day further than here is nowhere on earth
  const period = isCheck ? null : periodOf(query, new Date(env.now() + 14 * 3_600_000).toISOString().slice(0, 10))

  const surfaces = await apiSurfaces(env.contracts, orgId, actor.userId, documentId)
  const { contract, now, before } = surfaces
  if (!now) throw new ApiLogRefused('contract_unreadable')
  const isRead = personal.length === 0 && missing.length === 0
  const read = isRead ? readLogRows(table, columns, { routes: routesOf(surfaces), servers: [...new Set([...now.servers, ...(before?.servers ?? [])])] }, { prefix: query.prefix, dates: query.dates }) : null
  const answer: ApiLogImport = {
    isStored: !isCheck,
    columns,
    missing,
    personal,
    file: fileJson(table, new Set(personal.map((p) => p.column))),
    prefix: read ? read.prefix : (query.prefix ?? null),
    days: read?.days ?? null,
    counts: read?.counts ?? { ...NO_COUNTS, rows: table.rows.length },
    unmatched: read?.unmatched ?? [],
    replaces: 0,
  }
  const { db } = env.contracts
  if (isCheck) {
    const { name, from, to } = query
    if (name !== undefined && from !== undefined && to !== undefined) {
      const replaces = await db.withOrg(
        orgId,
        async (tx) => {
          const apiId = await findApi(tx, contract)
          return apiId === null ? [] : replacedLogs(tx, apiId, { name, from, to })
        },
        { userId: actor.userId, name: 'specs.api_callers.check_log' },
      )
      answer.replaces = replaces.length
    }
    return { projectId: contract.projectId, answer }
  }

  if (!read || !period) throw new TypeError('a log that is stored was read')
  if (read.days?.order === 'ambiguous') throw new ApiLogRefused('dates_ambiguous')
  if (read.days && read.days.last > period.to) throw new ApiLogRefused('outside_period')
  if (read.callers.length === 0) throw new ApiLogRefused('nothing_matched')
  answer.replaces = await db.withOrg(
    orgId,
    async (tx) => {
      const at = new Date(env.now())
      const apiId = await holdApi(tx, contract, at)
      const log = { id: Bun.randomUUIDv7(), name: query.name!, ...period }
      const replaced = await deleteLogs(tx, apiId, await replacedLogs(tx, apiId, log))
      if ((await logsOf(tx, apiId)).length >= L.logs) throw new ApiError('limit_reached', undefined, { details: { limit: 'api_caller_logs', max: L.logs } })
      await insertLog(tx, apiId, { ...log, rows: read.counts.rows, unmatched: read.counts.unmatched, mapping: columns, importedBy: actor.userId, at, callers: read.callers })
      await recordSpecsEvent(tx, env.events, {
        projectId: contract.projectId,
        verb: 'specs.api_callers.log_imported',
        objectType: 'spec_document',
        objectId: documentId,
        documentId,
        ...eventActor(actor),
        // never what the log is called, its routes or who calls
        data: { project_id: contract.projectId, rows: read.counts.rows, matched: read.counts.matched, routes: read.counts.routes, callers: read.counts.callers, replaced },
        meta: actor.meta,
      })
      return replaced
    },
    { userId: actor.userId, name: 'specs.api_callers.import_log' },
  )
  return { projectId: contract.projectId, answer }
}
