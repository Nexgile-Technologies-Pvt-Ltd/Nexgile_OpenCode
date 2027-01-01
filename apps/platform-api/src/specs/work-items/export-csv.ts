/**
 * WI-6: a view of a project's work items as CSV (`GET …/spec-projects/:projectId/work-items/export.csv`). The rows are
 * the ones the table lists for the same filters and sort (`queryItems`, phases relative to today resolved in the
 * viewer's time zone), the columns the ones the table shows, in its order, with its header words and its values as
 * words (statuses, priorities and types as en.json names them, a phase's or spec's name, a former member as such).
 * Group rows are not rows: the CSV is the flat list in the view's sort.
 *
 * The file is UTF-8 with a byte order mark (so a spreadsheet reads other scripts and emoji), a header row, and lines
 * ending in CRLF (RFC 4180). Each cell goes through `csvCell` (`@nexgile/shared/audit/csv`): a value starting with `=`,
 * `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet shows it as text and never runs it as a
 * formula, and a cell with a quote, a comma or a line break is quoted. A view with more than
 * `WORK_ITEM_EXPORT_LIMITS.rows` items is refused before anything is read (422 `limit_reached`, `rows_per_export`):
 * the file never holds part of a view.
 */
import type { OrgTx } from '@nexgile/db'
import {
  WORK_ITEM_DEFAULT_COLUMNS,
  WORK_ITEM_EXPORT_LIMITS,
  WORK_ITEM_TABLE_COLUMNS,
  type WorkItemExportQuery,
  type WorkItemListItem,
  type WorkItemPriority,
  type WorkItemQueryField,
  type WorkItemStatus,
  type WorkItemTableColumn,
  type WorkItemType,
} from '@nexgile/platform-client'
import { csvFile, csvName, type CsvSeparator, csvTimeHead, csvTimes } from '@nexgile/shared/audit/csv'
import { LOCALE_REGISTRY } from '@nexgile/shared/i18n'
import { ApiError } from '../../http/errors.ts'
import { pullRequestName } from '../repo-sync/host-pages.ts'
import { countItems, queryItems, type QueryScope } from './query.ts'
import { uuidArray } from './rules.ts'

/** The header of each column: the table's own words (`specs.views.columns.*`). */
export const EXPORT_HEADER_KEYS: Readonly<Record<WorkItemTableColumn, string>> = {
  key: 'specs.views.columns.key',
  title: 'specs.views.columns.title',
  status: 'specs.views.columns.status',
  priority: 'specs.views.columns.priority',
  type: 'specs.views.columns.type',
  assignee: 'specs.views.columns.assignee',
  phase: 'specs.views.columns.phase',
  labels: 'specs.views.columns.labels',
  start: 'specs.views.columns.start',
  due: 'specs.views.columns.due',
  spec: 'specs.views.columns.spec',
  pullRequests: 'specs.views.columns.pullRequests',
  updated: 'specs.views.columns.updated',
}

const STATUS_KEYS: Readonly<Record<WorkItemStatus, string>> = {
  backlog: 'specs.workItems.status.backlog',
  ready: 'specs.workItems.status.ready',
  blocked: 'specs.workItems.status.blocked',
  in_progress: 'specs.workItems.status.inProgress',
  in_review: 'specs.workItems.status.inReview',
  done: 'specs.workItems.status.done',
  canceled: 'specs.workItems.status.canceled',
}

const PRIORITY_KEYS: Readonly<Record<WorkItemPriority, string>> = {
  urgent: 'specs.workItems.priority.urgent',
  high: 'specs.workItems.priority.high',
  medium: 'specs.workItems.priority.medium',
  low: 'specs.workItems.priority.low',
  none: 'specs.workItems.priority.none',
}

const TYPE_KEYS: Readonly<Record<WorkItemType, string>> = {
  feature: 'specs.workItems.type.feature',
  bug: 'specs.workItems.type.bug',
  chore: 'specs.workItems.type.chore',
  test: 'specs.workItems.type.test',
  docs: 'specs.workItems.type.docs',
}

const FORMER_MEMBER = 'specs.workItems.formerMember'
/** A member whose account has no name yet. */
const UNNAMED_MEMBER = 'specs.members.unnamed'

/** The item fields each column reads (besides the key, which every listed item carries). */
const COLUMN_FIELDS: Readonly<Record<WorkItemTableColumn, readonly WorkItemQueryField[]>> = {
  key: [],
  title: ['title'],
  status: ['status'],
  priority: ['priority'],
  type: ['type'],
  assignee: ['assigneeId', 'assigneeName', 'assigneeFormer'],
  phase: ['phaseId'],
  labels: ['labels'],
  start: ['startDate'],
  due: ['dueDate'],
  spec: ['specId'],
  pullRequests: ['pullRequests'],
  updated: [],
}

/** The English words of en.json (the only locale), by key; the key itself if en.json has none. */
export type Words = (key: string) => string
const MESSAGES = LOCALE_REGISTRY.en.messages as Record<string, string>
export const englishWords: Words = (key) => MESSAGES[key] ?? key

/** Names the items refer to by id. */
export interface ExportNames {
  phases: ReadonlyMap<string, string>
  specs: ReadonlyMap<string, string>
}

/**
 * The columns of the file: those asked for in their order (each once), the key and title first when they were left
 * out (the table always shows them); the table's default columns when none were asked for.
 */
export function exportColumns(asked: readonly WorkItemTableColumn[] | undefined): WorkItemTableColumn[] {
  if (!asked || asked.length === 0) return [...WORK_ITEM_DEFAULT_COLUMNS]
  const kept = [...new Set(asked)].filter((c) => (WORK_ITEM_TABLE_COLUMNS as readonly string[]).includes(c))
  const fixed = (['key', 'title'] as const).filter((c) => !kept.includes(c))
  return [...fixed, ...kept]
}

/** The fields the list must return for `columns`. */
export function exportFields(columns: readonly WorkItemTableColumn[]): WorkItemQueryField[] {
  return [...new Set(columns.flatMap((c) => COLUMN_FIELDS[c]))].sort()
}

/** One cell's value as the table shows it (null for an empty cell). */
export function exportValue(column: WorkItemTableColumn, item: WorkItemListItem, names: ExportNames, words: Words, timeZone?: string): string | null {
  switch (column) {
    case 'key':
      return item.key === undefined ? null : csvName(item.key)
    case 'title':
      return item.title ?? null
    case 'status':
      // WI-4: a status of the project's own by its name (formula-safe like every cell), else the category's words
      return item.status ? (item.statusName ?? words(STATUS_KEYS[item.status])) : null
    case 'priority':
      return item.priority ? words(PRIORITY_KEYS[item.priority]) : null
    case 'type':
      return item.type ? words(TYPE_KEYS[item.type]) : null
    case 'assignee':
      if (!item.assigneeId) return null
      return item.assigneeFormer ? words(FORMER_MEMBER) : item.assigneeName || words(UNNAMED_MEMBER)
    case 'phase':
      return item.phaseId ? csvName(names.phases.get(item.phaseId) ?? '') || null : null
    case 'labels':
      return (item.labels ?? []).length > 0 ? csvName((item.labels ?? []).map((l) => l.name).join(', ')) : null
    case 'start':
      return item.startDate ?? null
    case 'due':
      return item.dueDate ?? null
    case 'spec':
      return item.specId ? (names.specs.get(item.specId) ?? null) : null
    case 'pullRequests':
      return (item.pullRequests ?? []).length > 0 ? (item.pullRequests ?? []).map((pr) => pullRequestName({ provider: pr.provider ?? 'github', fullName: pr.repo }, pr.number)).join(', ') : null
    case 'updated':
      return csvTimes(timeZone)(item.updatedAt) || null
  }
}

/** PAS-2: the last column of a file with work from before the project was planned here; a file without any has it not. */
export const FROM_PAST_HEADER_KEY = 'specs.pastWork.mark'
const YES = 'specs.pastWork.exportYes'

/** The whole file: the header row and one row per item. `timeZone`: the clock of its times, which a spreadsheet can sort then. */
export function workItemsCsv(columns: readonly WorkItemTableColumn[], items: readonly WorkItemListItem[], names: ExportNames, words: Words = englishWords, { separator, timeZone }: { separator?: CsvSeparator; timeZone?: string } = {}): string {
  const past = items.some((item) => item.fromPast)
  const header = [...columns.map((c) => csvTimeHead(words(EXPORT_HEADER_KEYS[c]), c === 'updated' ? timeZone : undefined)), ...(past ? [words(FROM_PAST_HEADER_KEY)] : [])]
  return csvFile([header, ...items.map((item) => [...columns.map((c) => exportValue(c, item, names, words, timeZone)), ...(past ? [item.fromPast ? words(YES) : null] : [])])], separator)
}

/** The file's name: the project's key and today's date (`NEX-work-items-2027-03-14.csv`). */
export const exportFileName = (projectKey: string, today: string) => `${projectKey}-work-items-${today}.csv`

export interface WorkItemsExport {
  csv: string
  rows: number
  columns: WorkItemTableColumn[]
}

/** What the export writes, read in the request's transaction; `maxRows` is `WORK_ITEM_EXPORT_LIMITS.rows` but in tests. */
export async function exportWorkItems(tx: OrgTx, scope: QueryScope, query: WorkItemExportQuery, opts: { maxRows?: number; onLimit?: () => void } = {}): Promise<WorkItemsExport> {
  const maxRows = opts.maxRows ?? WORK_ITEM_EXPORT_LIMITS.rows
  const { columns: asked, tz: timeZone, separator, ...filters } = query
  const total = await countItems(tx, scope, filters)
  if (total > maxRows) {
    opts.onLimit?.()
    throw new ApiError('limit_reached', `The view has ${total} items; an export holds at most ${maxRows}. Narrow the filters to export it.`, {
      details: { limit: 'rows_per_export', max: maxRows, count: total },
    })
  }
  const columns = exportColumns(asked)
  // one read of at most maxRows (an item added since the count is left out rather than cut in two pages)
  const { items } = total === 0 ? { items: [] } : await queryItems(tx, scope, { ...filters, fields: exportFields(columns), limit: maxRows })
  const names: ExportNames = {
    phases: columns.includes('phase') ? await phaseNames(tx, scope.projectId) : new Map(),
    specs: columns.includes('spec') ? await specNames(tx, [...new Set(items.map((i) => i.specId).filter((id): id is string => !!id))]) : new Map(),
  }
  return { csv: workItemsCsv(columns, items, names, englishWords, { separator, timeZone }), rows: items.length, columns }
}

async function phaseNames(tx: OrgTx, projectId: string | null): Promise<Map<string, string>> {
  if (!projectId) return new Map()
  const rows = await tx.named('specs.work_items.export_phases')<{ id: string; name: string }>`
    select id, name from spec_project_phases where org_id = ${tx.orgId} and project_id = ${projectId}`
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** The live specs' titles (a deleted spec's cell is empty, as the table shows it). */
async function specNames(tx: OrgTx, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.work_items.export_specs')<{ id: string; title: string }>`
    select id, title from specs where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and deleted_at is null`
  return new Map(rows.map((r) => [r.id, r.title]))
}
