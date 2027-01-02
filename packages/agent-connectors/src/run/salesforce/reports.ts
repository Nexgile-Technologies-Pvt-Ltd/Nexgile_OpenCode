/**
 * The reports and dashboards of Salesforce: which there are, what one shows, and its rows and sums, also with other filters than its own.
 *
 * - What a report is made of: https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_get_reportmetadata.htm
 * - A run that takes a while: https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_instances_summaryasync.htm
 * - Its limits: https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/sforce_analytics_rest_api_limits_limitations.htm
 * - Dashboards: https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/analytics_api_dashboard_get_results.htm
 *
 * Salesforce counts the sums over all rows and gives at most 2,000 of these. So the sums are right also where rows are missing, and the answer
 * says how many there are.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { isText, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts, Prepare } from '../index.ts'
import { ID, idOf, isDay, like, listOf, moment, moneyOfCompany, quoted } from './records.ts'

type Shape = 'TABULAR' | 'SUMMARY' | 'MATRIX' | 'MULTI_BLOCK'
interface Filter { column: string; operator: string; value: string; isRunPageEditable?: boolean }
interface Grouped { name: string; dateGranularity?: string; sortOrder?: string }
interface Metadata {
  id: string
  name: string
  reportFormat: Shape
  reportType?: { type: string; label: string }
  reportFilters?: Filter[]
  reportBooleanFilter?: string | null
  standardDateFilter?: { column: string | null; durationValue: string | null; startDate: string | null; endDate: string | null } | null
  detailColumns?: string[]
  aggregates?: string[]
  groupingsDown?: Grouped[]
  groupingsAcross?: Grouped[]
  currency?: string | null
}
interface Column { label: string; dataType: string }
interface Extended { detailColumnInfo?: Record<string, Column>; aggregateColumnInfo?: Record<string, Column>; groupingColumnInfo?: Record<string, Column> }
interface Offered extends Column { filterable?: boolean; filterValues?: Array<{ name: string; label: string }> }
interface Described { reportMetadata: Metadata; reportExtendedMetadata: Extended; reportTypeMetadata?: { categories?: Array<{ label: string; columns?: Record<string, Offered> }> } }
type Cell = { label: string | null; value: Json }
interface Group { key: string; label: string; value: Json; groupings?: Group[] }
interface Result {
  allData?: boolean
  factMap: Record<string, { aggregates?: Cell[]; rows?: Array<{ dataCells: Cell[] }> }>
  groupingsDown?: { groupings?: Group[] } | null
  groupingsAcross?: { groupings?: Group[] } | null
  reportMetadata: Metadata
  reportExtendedMetadata: Extended
}

const REPORT_FIELDS = 'Id, Name, DeveloperName, FolderName, Format, Description, LastRunDate, LastModifiedDate'
const DASHBOARD_FIELDS = 'Id, Title, DeveloperName, FolderName, Description, LastModifiedDate'
const listed = (object: 'Report' | 'Dashboard', title: string, fields: string): Prepare => ({ input }) => {
  const where = [
    ...(isText(input.words) ? input.words.trim().split(/\s+/).slice(0, 20).map((word) => `${title} LIKE ${like(word)}`) : []),
    ...(isText(input.folder) ? [`FolderName = ${quoted(input.folder.trim())}`] : []),
    ...(isText(input.shape) ? [`Format = ${quoted(input.shape)}`] : []),
  ]
  return { question: `SELECT ${fields} FROM ${object}${where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`} ORDER BY ${title} ASC, Id ASC` }
}

const describe = async ({ ask }: Pick<FunctionParts, 'ask'>, report: string): Promise<Described> => {
  const { value } = await ask({ method: 'GET', path: '/analytics/reports/{report}/describe' }, { report })
  const found = value as unknown as Described
  if (!found.reportMetadata?.reportFormat) throw new TypeError('no description of a report')
  return found
}
const SHAPES: Readonly<Record<Shape, string>> = { TABULAR: 'rows', SUMMARY: 'groups', MATRIX: 'matrix', MULTI_BLOCK: 'joined' }
const offeredIn = ({ reportTypeMetadata: { categories = [] } = {} }: Described): Map<string, Offered> => new Map(categories.flatMap(({ columns = {} }) => Object.entries(columns)))

/** What people call a comparison, and what a report does. */
const HOW: Readonly<Record<string, string>> = { same: 'equals', other: 'notEqual', less: 'lessThan', more: 'greaterThan', at_most: 'lessOrEqual', at_least: 'greaterOrEqual', contains: 'contains', contains_not: 'notContain', begins_with: 'startsWith' }
const isOf = (operator: string): string => Object.keys(HOW).find((name) => HOW[name] === operator) ?? operator

/** A report of a company with one currency does not name it. */
const currencyOf = async (parts: Pick<FunctionParts, 'ask'>, { currency = null }: Metadata, { detailColumnInfo = {}, aggregateColumnInfo = {} }: Extended): Promise<string | null> =>
  currency ?? ([...Object.values(detailColumnInfo), ...Object.values(aggregateColumnInfo)].some(({ dataType }) => dataType === 'currency') ? moneyOfCompany(parts) : null)

const readSetup: AppFunction = async (parts) => {
  const described = await describe(parts, idOf(parts.input.report, 'report'))
  const { reportMetadata: made, reportExtendedMetadata: said } = described
  const offered = offeredIn(described)
  const currency = await currencyOf(parts, made, said)
  const titleOf = (column: string): string => said.detailColumnInfo?.[column]?.label ?? said.groupingColumnInfo?.[column]?.label ?? offered.get(column)?.label ?? column
  const { column: day, durationValue: range, startDate: from, endDate: to } = made.standardDateFilter ?? { column: null, durationValue: null, startDate: null, endDate: null }
  return {
    report: made.id, name: made.name, shape: SHAPES[made.reportFormat] ?? 'rows', about: made.reportType?.label ?? null, currency,
    columns: (made.detailColumns ?? []).map((column) => ({ column, title: titleOf(column), type: said.detailColumnInfo?.[column]?.dataType ?? 'string' })),
    groupedBy: [...(made.groupingsDown ?? []).map((one) => ({ ...one, isAcross: false })), ...(made.groupingsAcross ?? []).map((one) => ({ ...one, isAcross: true }))].map(({ name, dateGranularity: step, isAcross }) => ({ column: name, title: titleOf(name), step: isText(step) && step !== 'None' ? step : null, isAcross })),
    sums: (made.aggregates ?? []).map((sum) => ({ sum, title: said.aggregateColumnInfo?.[sum]?.label ?? sum })),
    filters: (made.reportFilters ?? []).map(({ column, operator, value }) => ({ column, title: titleOf(column), is: isOf(operator), value: value ?? '' })),
    filterRule: made.reportBooleanFilter ?? null,
    dates: isText(day) ? { column: day, title: titleOf(day), range: range ?? null, from: from ?? null, to: to ?? null } : null,
    canFilterBy: [...offered].filter(([, { filterable }]) => filterable === true).map(([column, { label, dataType, filterValues = [] }]) => ({ column, title: label, type: dataType, choices: filterValues.slice(0, 200).map(({ name }) => name) })),
  }
}

// ── A run ───────────────────────────────────────────────────────────────────────────────

/** "You can add up to 20 custom field filters when you run a report." */
const MOST_FILTERS = 20
/** A comma in a value means "or", and between two quotation marks it is only a sign. */
function valueOf(value: string): string {
  if (value.includes('"')) throw new BadInput('A report cannot be asked for a value with a straight quotation mark in it.')
  return value.includes(',') ? `"${value}"` : value
}
interface Wanted { column: string; is: string; values?: string[] }
const TEXTS = new Set(['string', 'textarea', 'email', 'phone', 'url', 'picklist', 'multipicklist', 'combobox', 'encryptedstring', 'html'])
const NUMBERS = new Set(['int', 'long', 'double', 'currency', 'percent'])
function filterOf(offered: ReadonlyMap<string, Offered>, { column, is, values = [] }: Wanted): Filter {
  const there = offered.get(column)
  if (!there || there.filterable !== true) throw new BadInput(`This report cannot be filtered by "${startOf(column, 80)}". What it can be filtered by stands in "canFilterBy" of its setup.`)
  if (is === 'empty' || is === 'not_empty') return { column, operator: is === 'empty' ? 'equals' : 'notEqual', value: '' }
  if (values.length === 0) throw new BadInput(`The filter on "${column}" has no value. For a field without one, write "empty".`)
  const { dataType: type, filterValues: choices = [] } = there
  if (['contains', 'contains_not', 'begins_with'].includes(is) && !TEXTS.has(type)) throw new BadInput(`"${column}" is no text, so nothing can be in it: ask with "same", "more" or "less".`)
  if (['more', 'less', 'at_least', 'at_most'].includes(is) && values.length > 1) throw new BadInput(`"${column}" is more or less than one value, and there are ${values.length}.`)
  for (const value of values) {
    if (NUMBERS.has(type) && !/^-?\d{1,18}(?:\.\d{1,18})?$/.test(value)) throw new BadInput(`"${column}" is a number, such as "12.50".`)
    if (type === 'date' && !isDay(value)) throw new BadInput(`"${column}" is a day, such as "2027-03-31".`)
    if (type === 'boolean' && !['true', 'false'].includes(value)) throw new BadInput(`"${column}" is true or false.`)
    if (type === 'picklist' && choices.length > 0 && ['same', 'other'].includes(is) && !choices.some(({ name, label }) => value === name || value === label)) throw new BadInput(`"${column}" has no choice ${JSON.stringify(startOf(value, 40))}. There is ${choices.slice(0, 20).map(({ name }) => `"${name}"`).join(', ')}.`)
  }
  return { column, operator: HOW[is]!, value: values.map((value) => (type === 'datetime' && !isDay(value) ? moment(value, column) : valueOf(value))).join(',') }
}

/** What Salesforce is asked for: the report as it stands there, with what the input changes. */
function wantedOf(described: Described, input: JsonObject): Metadata {
  const { reportMetadata: made } = described
  const offered = offeredIn(described)
  const own = listOf<Wanted & JsonObject>(input.filters).map((one) => filterOf(offered, one))
  const isAlone = input.withoutItsFilters === true
  const before = isAlone ? [] : (made.reportFilters ?? [])
  if (before.length + own.length > MOST_FILTERS) throw new BadInput(`A report takes ${MOST_FILTERS} filters, and with those of the report these are ${before.length + own.length}.`)
  const rule = isAlone || !isText(made.reportBooleanFilter) ? null : [`(${made.reportBooleanFilter})`, ...own.map((_, index) => before.length + index + 1)].join(' AND ')
  const { from, to, dateColumn, range } = input
  const dates = made.standardDateFilter ?? null
  const hasDates = [from, to, dateColumn, range].some(isText)
  if (isText(range) && !/^[A-Z][A-Z0-9_]*$/.test(range)) throw new BadInput('"range" is one of Salesforce, such as "THIS_WEEK" or "LAST_FISCAL_QUARTER".')
  if (isText(range) && (isText(from) || isText(to))) throw new BadInput('Say a range such as "THIS_WEEK", or the first and the last day, not both.')
  const column = isText(dateColumn) ? dateColumn : (dates?.column ?? null)
  if (hasDates && !isText(column)) throw new BadInput('This report has no day of its own to go by. Say in "dateColumn" which one is meant.')
  for (const [name, day] of [['from', from], ['to', to]] as const) if (isText(day) && !isDay(day)) throw new BadInput(`"${name}" has to be a day, such as "2027-03-31".`)
  return {
    ...made,
    reportFilters: [...before, ...own], reportBooleanFilter: rule,
    // the number of all rows tells later whether some are missing
    aggregates: made.aggregates?.includes('RowCount') ? made.aggregates : [...(made.aggregates ?? []), 'RowCount'],
    ...(hasDates && { standardDateFilter: isText(range) ? { column, durationValue: range, startDate: null, endDate: null } : { column, durationValue: 'CUSTOM', startDate: isText(from) ? from : null, endDate: isText(to) ? to : null } }),
  }
}

/** So long in all until the answer says that it takes longer. */
const WAITS = [300, 700, 1_000, 2_000, 3_000] as const
const runReport: AppFunction = async (parts): Promise<JsonObject> => {
  const { input, ask, wait } = parts
  const report = idOf(input.report, 'report')
  let run: string
  if (isText(input.run)) run = idOf(input.run, 'run')
  else {
    const described = await describe(parts, report)
    if (described.reportMetadata.reportFormat === 'MULTI_BLOCK') throw new BadInput('This report joins several ones, and Salesforce gives no program its result. Take one of the reports that are in it.')
    const hasRows = described.reportMetadata.reportFormat === 'TABULAR' || input.withoutRows !== true
    const { value } = await ask({ method: 'POST', path: '/analytics/reports/{report}/instances', query: { includeDetails: '${input.rows}' }, body: { reportMetadata: '${input.wanted}' } }, { report, rows: String(hasRows), wanted: wantedOf(described, input) as unknown as JsonObject })
    run = idOf((value as { id?: Json }).id, 'run')
  }
  for (const ms of [...WAITS, 0]) {
    const { value } = await ask({ method: 'GET', path: '/analytics/reports/{report}/instances/{run}' }, { report, run })
    const { attributes: { status = null } = {}, ...result } = value as unknown as Result & { attributes?: { status?: string | null } }
    if (status === 'Error') throw new NotDone('Salesforce could not run this report. Somebody who can change it has to look at it over there.')
    if (result.factMap && (status === 'Success' || status === null)) {
      const currency = await currencyOf(parts, result.reportMetadata, result.reportExtendedMetadata)
      return { ...shownResult(parts, result, currency, input), isReady: true, run }
    }
    if (ms > 0) await wait(ms)
  }
  parts.note(`Salesforce is still at it, because the report is large. Nothing here is its result. Ask again with "run": "${run}", in a minute or later: it is kept for 24 hours.`)
  return { report, run, isReady: false, name: null, shape: null, currency: null, columns: [], groupedBy: [], total: [], groups: [], rows: [], allRows: null, isCut: false }
}

/** Salesforce adds with floating points: 10083.333333333333939663134515285. Behind the sixth place is only what this leaves. */
export const plain = (value: number): string => (Number.isInteger(value) ? value.toFixed(0) : value.toFixed(6).replace(/\.?0+$/, ''))
interface Amount { amount: number | null; currency: string | null }
const isAmount = (value: Json): value is Json & Amount => typeof value === 'object' && value !== null && !Array.isArray(value) && 'amount' in value
/** A cell as people and programs read it: an amount with its currency, a day as 2027-03-31, and nothing as null. */
function textOf({ label, value }: Cell, type: string, currency: string | null): string | null {
  if (value === null || value === '' || value === undefined) return null
  if (isAmount(value)) return value.amount === null ? null : [plain(value.amount), value.currency ?? currency].filter(isText).join(' ')
  if (typeof value === 'number') return type === 'currency' && currency !== null ? `${plain(value)} ${currency}` : plain(value)
  if (typeof value === 'boolean') return String(value)
  if (type === 'datetime' && typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(Date.parse(value)).toISOString().replace(/\.\d{3}Z$/, 'Z')
  if (type === 'date' && typeof value === 'string') return value.slice(0, 10)
  return isText(label) ? label : String(value)
}
/** A name that leads to a record has the number of it as its value. */
const recordOf = ({ label, value }: Cell): string | null => (typeof value === 'string' && value !== label && ID.test(value) && /\d/.test(value) ? value : null)

/** So many groups fit in one answer. */
const MOST_GROUPS = 1_000
/** "The API returns up to the first 2,000 report rows." */
const MOST_ROWS = 2_000
interface Path { key: string; names: string[]; values: Array<string | null> }
const NO_PATH: Path = { key: 'T', names: [], values: [] }
const paths = (groups: readonly Group[], before: Path = NO_PATH): Path[] =>
  groups.flatMap(({ key, label, value, groupings = [] }) => {
    const here = { key, names: [...before.names, label ?? ''], values: [...before.values, typeof value === 'object' ? null : textOrNull(value)] }
    return [here, ...paths(groupings, here)]
  })

function shownResult({ note }: Pick<FunctionParts, 'note'>, { factMap, groupingsDown, groupingsAcross, allData, reportMetadata: made, reportExtendedMetadata: said }: Result, currency: string | null, input: JsonObject, most = { groups: MOST_GROUPS, rows: Math.min(typeof input.rows === 'number' ? input.rows : 200, MOST_ROWS) }): JsonObject {
  const sums = (cells: readonly Cell[] = []) => (made.aggregates ?? []).flatMap((sum, index) => {
    const cell = cells[index]
    if (!cell || sum === 'RowCount') return []
    const { label: title = sum, dataType: type = 'double' } = said.aggregateColumnInfo?.[sum] ?? {}
    const amount = isAmount(cell.value) ? cell.value.amount : typeof cell.value === 'number' ? cell.value : null
    return [{ sum, title, value: amount === null ? null : plain(amount), currency: type === 'currency' ? ((isAmount(cell.value) ? cell.value.currency : null) ?? currency) : null, text: cell.label ?? null }]
  })
  const at = (made.aggregates ?? []).indexOf('RowCount')
  const countOf = (cells: readonly Cell[] = []): number | null => { const value = at < 0 ? null : cells[at]?.value; return typeof value === 'number' ? value : null }
  const [down, across] = [paths(groupingsDown?.groupings ?? []), paths(groupingsAcross?.groupings ?? [])]
  const places = [NO_PATH, ...down].flatMap((row) => [NO_PATH, ...across].map((column) => ({ row, column, fact: factMap[`${row.key}!${column.key}`] })))
  const groups = places.filter(({ row, column, fact }) => fact && (row !== NO_PATH || column !== NO_PATH))
  if (groups.length > most.groups) note(`This report has ${groups.length} groups, and the first ${most.groups} are here. The total is that of all of them. Filter it to see the others.`)
  const columns = (made.detailColumns ?? []).map((column) => ({ column, title: said.detailColumnInfo?.[column]?.label ?? column, type: said.detailColumnInfo?.[column]?.dataType ?? 'string' }))
  const all = places.flatMap(({ row, column, fact }) => (fact?.rows ?? []).map(({ dataCells }) => ({ in: [...row.names, ...column.names], dataCells })))
  const rows = all.slice(0, most.rows).map(({ in: names, dataCells }) => ({
    in: names, cells: columns.map(({ type }, index) => { const cell = dataCells[index]; return cell ? textOf(cell, type, currency) : null }),
    records: columns.flatMap(({ column }, index) => { const record = dataCells[index] && recordOf(dataCells[index]); return record ? [{ column, record }] : [] }),
  }))
  const allRows = countOf(factMap['T!T']?.aggregates) ?? (allData === false ? null : all.length)
  const isCut = all.length > 0 && (allData === false || all.length > rows.length || (allRows !== null && allRows > rows.length))
  if (isCut) note(`${rows.length} rows${allRows === null ? '' : ` of ${allRows}`} are here${allData === false ? `, because Salesforce gives at most ${MOST_ROWS}` : ''}. The sums are those of all rows. Filter the report to see the others.`)
  return {
    report: made.id, name: made.name, shape: SHAPES[made.reportFormat] ?? 'rows', currency, columns,
    groupedBy: [...(made.groupingsDown ?? []).map(({ name }) => ({ column: name, isAcross: false })), ...(made.groupingsAcross ?? []).map(({ name }) => ({ column: name, isAcross: true }))].map((one) => ({ ...one, title: said.groupingColumnInfo?.[one.column]?.label ?? one.column })),
    total: sums(factMap['T!T']?.aggregates),
    groups: groups.slice(0, most.groups).map(({ row, column, fact }) => ({ names: row.names, values: row.values, across: column.names, rows: countOf(fact!.aggregates), sums: sums(fact!.aggregates) })),
    rows, allRows, isCut,
  }
}

// ── A dashboard ─────────────────────────────────────────────────────────────────────────

interface Component { id: string; componentData: number | null; title: string | null; header: string | null; footer: string | null; reportId: string | null; properties?: { visualizationType?: string } | null }
interface Dashboard {
  componentData: Array<{ componentId: string; reportResult: Result | null; status?: { dataStatus?: string; errorMessage?: string | null; refreshDate?: string | null } | null }>
  dashboardMetadata: { id: string; name: string; description?: string | null; components: Component[]; runningUser?: { displayName?: string | null } | null }
}
const readDashboard: AppFunction = async (parts) => {
  const { value } = await parts.ask({ method: 'GET', path: '/analytics/dashboards/{dashboard}' }, { dashboard: idOf(parts.input.dashboard, 'dashboard') })
  const { componentData: data, dashboardMetadata: made } = value as unknown as Dashboard
  if (!Array.isArray(data) || !made?.name) throw new TypeError('no dashboard')
  const quiet = { note: () => undefined }
  // one currency holds for all of them, and nobody has to ask for it twice
  const named = data.map(({ reportResult }) => reportResult).filter((one) => one !== null)
  let company: string | null | undefined
  for (const { reportMetadata, reportExtendedMetadata } of named) if (reportMetadata.currency === null || reportMetadata.currency === undefined) company ??= await currencyOf(parts, reportMetadata, reportExtendedMetadata)
  const tiles = made.components.map((one) => {
    const found = data.find(({ componentId }) => componentId === one.id) ?? (one.componentData === null ? undefined : data[one.componentData])
    const { dataStatus: state = 'DATA', errorMessage: problem = null, refreshDate: at = null } = found?.status ?? {}
    const result = found?.reportResult && state !== 'ERROR' ? shownResult(quiet, found.reportResult, found.reportResult.reportMetadata.currency ?? company ?? null, {}, { groups: 100, rows: 50 }) : null
    return {
      tile: one.id, title: [one.header, one.title].find(isText) ?? (result?.name as string | undefined) ?? null, footer: isText(one.footer) ? one.footer : null, looks: one.properties?.visualizationType ?? null, report: one.reportId ?? null,
      refreshedAt: isText(at) ? moment(at.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'), 'refreshDate') : null, problem: state === 'ERROR' ? (problem ?? 'Salesforce has no data for it.') : null,
      columns: result?.columns ?? [], groupedBy: result?.groupedBy ?? [], total: result?.total ?? [], groups: result?.groups ?? [], rows: result?.rows ?? [], isCut: result?.isCut === true || Object.keys(found?.reportResult?.factMap ?? {}).length > 101,
    }
  })
  return { dashboard: made.id, name: made.name, about: isText(made.description) ? made.description : null, seenAs: made.runningUser?.displayName ?? null, tiles }
}

export const PREPARE: Readonly<Record<string, Prepare>> = { 'list-reports': listed('Report', 'Name', REPORT_FIELDS), 'list-dashboards': listed('Dashboard', 'Title', DASHBOARD_FIELDS) }
export const RUN: Readonly<Record<string, AppFunction>> = { 'read-report-setup': readSetup, 'run-report': runReport, 'read-dashboard': readDashboard }
