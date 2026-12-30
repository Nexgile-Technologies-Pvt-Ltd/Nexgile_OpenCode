/**
 * The reports and dashboards of the made-up Salesforce. A report counts over the records that are there, or over rows of its own: so a test can have
 * one with 20,000 of them and add them up itself.
 *
 * Sources: `https://developer.salesforce.com/docs/atlas.en-us.api_analytics.meta/api_analytics/` with `sforce_analytics_rest_api_get_reportmetadata.htm`,
 * `sforce_analytics_rest_api_getreportrundata.htm`, `sforce_analytics_rest_api_instances_summaryasync.htm`,
 * `sforce_analytics_rest_api_report_error_codes.htm`, `sforce_analytics_rest_api_limits_limitations.htm` and `analytics_api_dashboard_get_results.htm`.
 */
import { type Answer, BadCommand, type Input, isRecord, onlyFields, textIn } from '../core.ts'
import { json, No, type Row } from './no.ts'
import type { FieldKind, Value } from './soql.ts'

/** What a report needs of the records around it. */
export interface ReportWorld {
  now(): Date
  /** The records of a kind, in the order in which they were made. */
  rows(kind: string): Row[]
  row(id: string): Row | null
  /** Whether this person may see the field. */
  sees(person: string, kind: string, field: string): boolean
  /** The money of the company: how much one of the first is in each. */
  rates(): Readonly<Record<string, number>>
  /** Makes the record of a report or a dashboard, which a question in SOQL finds. */
  put(kind: 'Report' | 'Dashboard', values: Record<string, Value>): string
  drop(id: string): void
}
interface Column { label: string; type: FieldKind; field: string; /** The record that the name leads to. */ of?: string; choices?: readonly string[] }
const TIMES: Record<string, Column> = { CREATED_DATE: { label: 'Created Date', type: 'datetime', field: 'CreatedDate' } }
/** By the kind of record: its columns, and which day a report goes by. */
const TYPES: Readonly<Record<string, { type: string; label: string; day: string; columns: Readonly<Record<string, Column>> }>> = {
  Opportunity: {
    type: 'Opportunity', label: 'Opportunities', day: 'CLOSE_DATE',
    columns: {
      OPPORTUNITY_NAME: { label: 'Opportunity Name', type: 'string', field: 'Name', of: 'Id' }, ACCOUNT_NAME: { label: 'Account Name', type: 'string', field: 'AccountId', of: 'AccountId' }, STAGE_NAME: { label: 'Stage', type: 'picklist', field: 'StageName', choices: ['Prospecting', 'Negotiation', 'Closed Won', 'Closed Lost'] },
      AMOUNT: { label: 'Amount', type: 'currency', field: 'Amount' }, PROBABILITY: { label: 'Probability (%)', type: 'percent', field: 'Probability' }, CLOSE_DATE: { label: 'Close Date', type: 'date', field: 'CloseDate' }, FULL_NAME: { label: 'Opportunity Owner', type: 'string', field: 'OwnerId', of: 'OwnerId' },
      'Opportunity.Region__c': { label: 'Region', type: 'picklist', field: 'Region__c', choices: ['North', 'South, coast', 'West'] }, ...TIMES,
    },
  },
  Lead: {
    type: 'LeadList', label: 'Leads', day: 'CREATED_DATE',
    columns: {
      LAST_NAME: { label: 'Last Name', type: 'string', field: 'LastName', of: 'Id' }, FIRST_NAME: { label: 'First Name', type: 'string', field: 'FirstName' }, COMPANY: { label: 'Company / Account', type: 'string', field: 'Company' }, EMAIL: { label: 'Email', type: 'email', field: 'Email' },
      STATUS: { label: 'Lead Status', type: 'picklist', field: 'Status', choices: ['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted', 'Closed - Not Converted'] }, LEAD_SOURCE: { label: 'Lead Source', type: 'picklist', field: 'LeadSource', choices: ['Web', 'Phone Inquiry', 'Partner Referral', 'Other'] },
      'Lead.Score__c': { label: 'Score', type: 'double', field: 'Score__c' }, EMAIL_OPT_OUT: { label: 'Email Opt Out', type: 'boolean', field: 'HasOptedOutOfEmail' }, OWNER: { label: 'Lead Owner', type: 'string', field: 'OwnerId', of: 'OwnerId' }, ...TIMES,
    },
  },
  Case: {
    type: 'CaseList', label: 'Cases', day: 'CREATED_DATE',
    columns: {
      CASE_NUMBER: { label: 'Case Number', type: 'string', field: 'CaseNumber', of: 'Id' }, SUBJECT: { label: 'Subject', type: 'string', field: 'Subject' }, STATUS: { label: 'Status', type: 'picklist', field: 'Status', choices: ['New', 'Working', 'Escalated', 'Closed'] },
      PRIORITY: { label: 'Priority', type: 'picklist', field: 'Priority', choices: ['High', 'Medium', 'Low'] }, 'Case.Refund__c': { label: 'Refund', type: 'currency', field: 'Refund__c' }, 'Case.Margin__c': { label: 'Margin', type: 'currency', field: 'Margin__c' }, OWNER: { label: 'Case Owner', type: 'string', field: 'OwnerId', of: 'OwnerId' }, ...TIMES,
    },
  },
}
type Shape = 'TABULAR' | 'SUMMARY' | 'MATRIX' | 'MULTI_BLOCK'
const SHAPES: Readonly<Record<Shape, string>> = { TABULAR: 'Tabular', SUMMARY: 'Summary', MATRIX: 'Matrix', MULTI_BLOCK: 'MultiBlock' }
interface Filter { column: string; operator: string; value: string; isRunPageEditable?: boolean }
interface Grouped { name: string; dateGranularity: string; sortOrder: string; sortAggregate: string | null }
interface Metadata {
  [name: string]: unknown
  id: string; name: string; reportFormat: Shape; sortBy: Array<{ sortColumn: string; sortOrder: string }>; reportFilters: Filter[]; reportBooleanFilter: string | null; detailColumns: string[]; aggregates: string[]; groupingsDown: Grouped[]; groupingsAcross: Grouped[]
  standardDateFilter: { column: string; durationValue: string; startDate: string | null; endDate: string | null }
}
interface Report { kind: string; made: Metadata; own: Row[] | null; /** Still at it for so many questions. */ asks: number; fails: boolean }
interface Run { id: string; report: string; by: string; at: string; left: number; fails: boolean; body: () => Record<string, unknown> }
interface Dashboard { id: string; name: string; tiles: Array<{ id: string; report: string; title: string | null; looks: string; problem: string | null }>; at: string; by: string }

/** "The API returns up to the first 2,000 report rows." "You can add up to 20 custom field filters". "up to 500 synchronous", "up to 1,200 asynchronous requests per hour". */
const [MOST_ROWS, MOST_FILTERS, SYNC_AN_HOUR, ASYNC_AN_HOUR] = [2_000, 20, 500, 1_200]
const HOUR = 3_600_000
const DAY = 24 * HOUR
const TEXTS = new Set<FieldKind>(['string', 'picklist', 'email', 'phone', 'url', 'textarea', 'multipicklist'])
const bad = (message: string) => new No(400, 'BAD_REQUEST', message)
const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** What a filter and the order of the rows go by: the text that people see, and nothing as an empty one. */
const readerOf = (world: ReportWorld, column: Column) => (row: Row): string | number => {
  const there = column.of === undefined || column.of === 'Id' ? (row.get(column.field) ?? '') : (world.row(String(row.get(column.field)))?.get('Name') ?? '')
  return typeof there === 'number' ? there : String(there).toLowerCase()
}

export class Reports {
  private readonly reports = new Map<string, Report>()
  private readonly dashboards = new Map<string, Dashboard>()
  private readonly runs = new Map<string, Run>()
  private ran: { sync: number[]; async: number[] } = { sync: [], async: [] }
  private count = 0
  constructor(private readonly world: ReportWorld) {}

  // ── What there is ──────────────────────────────────────────────────────────────────

  add(input: Input): string {
    onlyFields(input, 'name', 'about', 'shape', 'columns', 'down', 'across', 'sums', 'filters', 'rule', 'rows', 'folder', 'asks', 'fails', 'day', 'sort')
    const name = textIn(input, 'name')
    const kind = (input.about as string | undefined) ?? 'Opportunity'
    const type = TYPES[kind]
    if (!type) throw new BadCommand(`about is one of ${Object.keys(TYPES).join(', ')}`)
    const shape = ((input.shape as string | undefined) ?? 'SUMMARY') as Shape
    if (!Object.hasOwn(SHAPES, shape)) throw new BadCommand(`shape is one of ${Object.keys(SHAPES).join(', ')}`)
    const list = (field: string, usual: string[]): string[] => {
      const value = input[field] ?? usual
      if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) throw new BadCommand(`${field} is a list of texts`)
      return value as string[]
    }
    const grouped = (field: string, usual: string[]): Grouped[] => list(field, usual).map((one) => { const [column = '', step = 'None'] = one.split(':'); return { name: column, dateGranularity: step, sortOrder: 'Asc', sortAggregate: null } })
    const own = typeof input.rows === 'number' ? this.madeUp(kind, name, input.rows) : null
    const id = this.world.put('Report', { Name: name, DeveloperName: name.replace(/[^A-Za-z0-9]+/g, '_'), FolderName: (input.folder as string | undefined) ?? 'Sales', Format: SHAPES[shape], Description: null, LastRunDate: null })
    const made: Metadata = {
      id, name, developerName: name.replace(/[^A-Za-z0-9]+/g, '_'), reportFormat: shape, reportType: { type: type.type, label: type.label }, folderId: '00l000000000001AAA', description: null, currency: Object.keys(this.world.rates()).length > 1 ? Object.keys(this.world.rates())[0] : null, scope: 'organization', showGrandTotal: true, showSubtotals: true, hasDetailRows: true, hasRecordCount: true,
      historicalSnapshotDates: [], sortBy: list('sort', []).map((one) => { const [sortColumn = '', sortOrder = 'Asc'] = one.split(':'); return { sortColumn, sortOrder } }), detailColumns: list('columns', Object.keys(type.columns).slice(0, 4)), aggregates: list('sums', ['RowCount']), reportFilters: ((input.filters as Filter[] | undefined) ?? []).map((one) => ({ isRunPageEditable: true, ...one })), reportBooleanFilter: (input.rule as string | undefined) ?? null,
      groupingsDown: shape === 'TABULAR' ? [] : grouped('down', [kind === 'Opportunity' ? 'STAGE_NAME' : 'STATUS']), groupingsAcross: shape === 'MATRIX' ? grouped('across', ['CLOSE_DATE:Month']) : [], standardDateFilter: { column: (input.day as string | undefined) ?? type.day, durationValue: 'CUSTOM', startDate: null, endDate: null },
    }
    for (const column of [...made.detailColumns, ...made.groupingsDown.map((one) => one.name), ...made.groupingsAcross.map((one) => one.name), ...made.sortBy.map((one) => one.sortColumn)]) if (!Object.hasOwn(type.columns, column)) throw new BadCommand(`${kind} has the columns ${Object.keys(type.columns).join(', ')}`)
    this.reports.set(id.slice(0, 15), { kind, made, own, asks: typeof input.asks === 'number' ? input.asks : 0, fails: input.fails === true })
    return id
  }
  board(input: Input): string {
    onlyFields(input, 'name', 'reports', 'problem', 'about')
    const all = input.reports
    if (!Array.isArray(all) || all.some((one) => typeof one !== 'string' || !this.reports.has(one.slice(0, 15)))) throw new BadCommand('reports is a list of the numbers of reports')
    const id = this.world.put('Dashboard', { Title: textIn(input, 'name'), DeveloperName: textIn(input, 'name').replace(/[^A-Za-z0-9]+/g, '_'), FolderName: 'Sales', Description: (input.about as string | undefined) ?? null })
    const tiles = (all as string[]).map((report, index) => ({ id: `01a${String(index + 1).padStart(12, '0')}AAA`, report, title: index === 0 ? null : `Part ${index + 1}`, looks: index === 0 ? 'Bar' : 'Metric', problem: null }))
    // a part whose data somebody has taken away
    if (typeof input.problem === 'string') tiles.push({ id: '01a000000000099AAA', report: tiles[0]?.report ?? '', title: 'Broken', looks: 'Table', problem: input.problem as never })
    this.dashboards.set(id.slice(0, 15), { id, name: textIn(input, 'name'), tiles, at: this.world.now().toISOString(), by: 'Adam Admin' })
    return id
  }
  /** The rows that a report counts, as an administrator can read them. */
  counted(id: string): Array<Record<string, Value>> {
    const found = this.reports.get(id.slice(0, 15))
    if (!found) throw new BadCommand('there is no such report')
    return (found.own ?? this.world.rows(found.kind)).map((row) => Object.fromEntries(row))
  }
  drop(id: string): void {
    this.reports.delete(id.slice(0, 15))
    this.world.drop(id)
  }
  /** Rows that are only in this report. The same name gives the same ones. */
  private madeUp(kind: string, seed: string, count: number): Row[] {
    let state = [...seed].reduce((sum, sign) => (sum * 31 + sign.codePointAt(0)!) >>> 0, 7)
    const any = (most: number): number => { state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0; return state % most }
    const { columns } = TYPES[kind]!
    const accounts = this.world.rows('Account')
    const users = this.world.rows('User')
    const money = Object.keys(this.world.rates())
    return Array.from({ length: count }, (_, index) => {
      const row: Row = new Map<string, Value>([['Id', `006${(index + 1).toString(36).toUpperCase().padStart(12, 'M')}AAA`], ['CurrencyIsoCode', money[any(money.length)]!]])
      for (const { field, type, choices } of Object.values(columns)) {
        if (field === 'AccountId') row.set(field, accounts[any(accounts.length)]!.get('Id')!)
        else if (field === 'OwnerId') row.set(field, users[any(users.length)]!.get('Id')!)
        else if (type === 'currency') row.set(field, any(50) === 0 ? null : any(5_000_000) / 100)
        else if (type === 'percent' || type === 'double') row.set(field, any(101))
        else if (type === 'date') row.set(field, new Date(Date.UTC(2027, any(12), 1 + any(28))).toISOString().slice(0, 10))
        else if (type === 'datetime') row.set(field, new Date(Date.UTC(2027, any(12), 1 + any(28), any(24))).toISOString())
        else if (choices) row.set(field, choices[any(choices.length)]!)
        else if (type === 'boolean') row.set(field, any(5) === 0)
        else row.set(field, `${field} ${index + 1}`)
      }
      return row
    })
  }

  // ── What a program asks ───────────────────────────────────────────────────────────────

  /** Null: this is no address of reports. */
  answer(person: string, method: string, path: string, query: URLSearchParams, bodyOf: () => Record<string, unknown>): Answer | null {
    const report = /^\/analytics\/reports(?:\/([^/]+)(?:\/(describe|instances)(?:\/([^/]+))?)?)?\/?$/.exec(path)
    if (report) {
      const [, id, what, run] = report
      if (id === undefined) return method === 'GET' ? json(200, [...this.reports.values()].slice(-200).map(({ made }) => ({ id: made.id, name: made.name, url: `/services/data/v69.0/analytics/reports/${made.id}` }))) : null
      const found = this.reports.get(id.slice(0, 15))
      if (!found || !/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(id)) throw new No(404, 'NOT_FOUND', 'The data you’re trying to access is unavailable.')
      if (what === 'describe' && method === 'GET') return json(200, this.described(person, found))
      const details = query.get('includeDetails') === 'true'
      if (what === undefined && (method === 'GET' || method === 'POST')) {
        this.limit('sync', SYNC_AN_HOUR, `You can't run more than ${SYNC_AN_HOUR} reports synchronously every 60 minutes. Try again later.`)
        return json(200, this.result(person, found, method === 'POST' ? this.wanted(found, bodyOf()) : found.made, details))
      }
      if (what === 'instances' && run === undefined && method === 'POST') {
        const wanted = this.wanted(found, bodyOf())
        // what is wrong in the question is said at once
        this.picked(found, wanted)
        this.limit('async', ASYNC_AN_HOUR, `You can't run more than ${ASYNC_AN_HOUR} reports asynchronously every 60 minutes. Try again later.`)
        const number = `0LG${(++this.count).toString(36).toUpperCase().padStart(12, '0')}AAA`
        this.runs.set(number, { id: number, report: found.made.id, by: person, at: this.world.now().toISOString(), left: found.asks, fails: found.fails, body: () => this.result(person, found, wanted, details) })
        return json(200, { id: number, status: 'New', url: `/services/data/v69.0/analytics/reports/${found.made.id}/instances/${number}`, ownerId: null, hasDetailRows: details, requestDate: this.world.now().toISOString(), completionDate: null, queryable: false })
      }
      if (what === 'instances' && run !== undefined) {
        const one = [...this.runs.values()].find(({ id: number, report: of }) => number.slice(0, 15) === run.slice(0, 15) && of === found.made.id)
        // "Asynchronous report run results are available within a 24-hour rolling period."
        if (!one || this.world.now().getTime() - Date.parse(one.at) > DAY) throw new No(404, 'NOT_FOUND', 'The data you’re trying to access is unavailable.')
        if (method === 'DELETE') { this.runs.delete(one.id); return { status: 204 } }
        if (method !== 'GET') return null
        const attributes = (status: string) => ({ id: one.id, reportId: found.made.id, reportName: found.made.name, type: 'ReportInstance', status, ownerId: null, requestDate: one.at, completionDate: status === 'Success' ? this.world.now().toISOString() : null, queryable: false })
        if (one.left > 0) { one.left--; return json(200, { attributes: attributes('Running'), allData: true, factMap: {}, groupingsAcross: null, groupingsDown: null, hasDetailRows: false, reportExtendedMetadata: null, reportMetadata: found.made }) }
        if (one.fails) return json(200, { attributes: attributes('Error'), allData: true, factMap: null, groupingsAcross: null, groupingsDown: null, hasDetailRows: false, reportExtendedMetadata: null, reportMetadata: found.made })
        return json(200, { ...one.body(), attributes: attributes('Success') })
      }
      return null
    }
    const board = /^\/analytics\/dashboards(?:\/([^/]+))?\/?$/.exec(path)
    if (!board || method !== 'GET') return null
    if (board[1] === undefined) return json(200, [...this.dashboards.values()].map(({ id, name }) => ({ id, name, resultsUrl: `/services/data/v69.0/analytics/dashboards/${id}`, statusUrl: `/services/data/v69.0/analytics/dashboards/${id}/status` })))
    const found = this.dashboards.get(board[1].slice(0, 15))
    if (!found) throw new No(404, 'NOT_FOUND', 'The data you’re trying to access is unavailable.')
    return json(200, {
      attributes: { dashboardId: found.id, dashboardName: found.name, statusUrl: `/services/data/v69.0/analytics/dashboards/${found.id}/status`, type: 'Dashboard' },
      componentData: found.tiles.map(({ id, report, problem }) => {
        const there = this.reports.get(report.slice(0, 15))
        const why = problem ?? (there ? null : 'The source report is unavailable; it has been deleted or isn’t accessible.')
        return { componentId: id, reportResult: why === null ? { ...this.result(person, there!, there!.made, false), attributes: null } : null, status: { dataStatus: why === null ? 'DATA' : 'ERROR', errorCode: why === null ? null : '201', errorMessage: why, errorSeverity: why === null ? null : 'Error', refreshDate: found.at.replace('Z', '+0000'), refreshStatus: 'IDLE' } }
      }),
      dashboardMetadata: {
        attributes: { type: 'DashboardMetadata' }, id: found.id, name: found.name, developerName: found.name.replace(/[^A-Za-z0-9]+/g, '_'), description: null, filters: [], folderId: '00l000000000001AAA', layout: null, runningUser: { displayName: found.by, id: '005000000000002AAA' }, dashboardType: 'SpecifiedUser',
        components: found.tiles.map(({ id, report, title, looks }, index) => ({ componentData: index, id, footer: null, header: null, title, type: 'Report', reportId: report, properties: { visualizationType: looks, aggregates: [], groupings: null, maxRows: null, sort: null, useReportChart: false } })),
      },
    })
  }
  private limit(way: 'sync' | 'async', most: number, words: string): void {
    const now = this.world.now().getTime()
    this.ran[way] = this.ran[way].filter((at) => now - at < HOUR)
    if (this.ran[way].length >= most) throw new No(403, 'FORBIDDEN', words)
    this.ran[way].push(now)
  }
  /** So many runs were asked for in the last hour. */
  used = (): { sync: number; async: number } => ({ sync: this.ran.sync.length, async: this.ran.async.length })
  use(count: number): void {
    this.ran.async = Array.from({ length: count }, () => this.world.now().getTime())
  }

  private columnsFor(person: string, { kind }: Report): Array<[string, Column]> {
    return Object.entries(TYPES[kind]!.columns).filter(([, { field }]) => this.world.sees(person, kind, field))
  }
  private titles(person: string, report: Report, made: Metadata) {
    const all = Object.fromEntries(this.columnsFor(person, report))
    const said = ({ label, type }: Column) => ({ label, dataType: type })
    const grouped = [...made.groupingsDown, ...made.groupingsAcross]
    return {
      detailColumnInfo: Object.fromEntries(made.detailColumns.flatMap((name) => (all[name] ? [[name, said(all[name])]] : []))),
      groupingColumnInfo: Object.fromEntries(grouped.flatMap(({ name }, index) => (all[name] ? [[name, { ...said(all[name]), groupingLevel: index }]] : []))),
      aggregateColumnInfo: Object.fromEntries(made.aggregates.flatMap((name) => {
        if (name === 'RowCount') return [[name, { label: 'Record Count', dataType: 'int', downGroupingContext: null, acrossGroupingContext: null }]]
        const column = all[name.slice(2)]
        return column ? [[name, { label: `${{ s: 'Sum of', a: 'Average', m: 'Smallest', x: 'Largest' }[name[0]!]} ${column.label}`, dataType: column.type, downGroupingContext: null, acrossGroupingContext: null }]] : []
      })),
    }
  }
  private shownTo(person: string, report: Report, made: Metadata): Metadata {
    const there = new Set(this.columnsFor(person, report).map(([name]) => name))
    return { ...made, detailColumns: made.detailColumns.filter((name) => there.has(name)), aggregates: made.aggregates.filter((name) => name === 'RowCount' || there.has(name.slice(2))) }
  }
  private described(person: string, report: Report) {
    const made = this.shownTo(person, report, report.made)
    return {
      attributes: { type: 'Report', reportId: made.id, reportName: made.name, describeUrl: `/services/data/v69.0/analytics/reports/${made.id}/describe`, instancesUrl: `/services/data/v69.0/analytics/reports/${made.id}/instances` },
      reportMetadata: made, reportExtendedMetadata: this.titles(person, report, made),
      reportTypeMetadata: { categories: [{ label: `${TYPES[report.kind]!.label}: Information`, columns: Object.fromEntries(this.columnsFor(person, report).map(([name, { label, type, choices = [] }]) => [name, { label, dataType: type, filterable: true, filterValues: choices.map((one) => ({ name: one, label: one })) }])) }] },
    }
  }
  /** The report with what the question says in place of its own. */
  private wanted({ made }: Report, { reportMetadata: given, ...others }: Record<string, unknown>): Metadata {
    if (Object.keys(others).length > 0) throw bad(`Unrecognized field "${Object.keys(others)[0]}"`)
    if (!isRecord(given)) throw bad('The request is invalid because there is no metadata. Specify metadata in the request body.')
    if (given.id !== undefined && given.id !== made.id) throw bad('The report ID in the metadata is another one than in the address.')
    if (given.reportFilters !== undefined && !Array.isArray(given.reportFilters)) throw bad('The request is invalid because there are no filters. Specify filters or set filters as an empty array to omit them.')
    return { ...made, ...given } as Metadata
  }

  // ── Counting ─────────────────────────────────────────────────────────────────────────

  private amount(row: Row, field: string): number | null {
    const value = row.get(field) ?? null
    const rates = this.world.rates()
    return typeof value === 'number' ? value / (rates[String(row.get('CurrencyIsoCode') ?? '')] ?? 1) : null
  }
  /** The rows that the filters leave. */
  private picked({ kind, own }: Report, { reportFilters: filters, reportBooleanFilter: rule, standardDateFilter: days, sortBy: sorts }: Metadata): Row[] {
    const { columns } = TYPES[kind]!
    if (filters.length > MOST_FILTERS) throw bad(`You can add up to ${MOST_FILTERS} filters.`)
    const tests = filters.map((one) => this.test(columns, one))
    const passes = (row: Row): boolean => (rule === null || rule === undefined ? tests.every((test) => test(row)) : byRule(rule, tests.map((test) => test(row))))
    if (rule !== null && rule !== undefined) byRule(rule, tests.map(() => true))
    const day = columns[days.column]
    if (!day) throw bad(`The column ${days.column} specified for the standard date filter is invalid.`)
    if (day.type !== 'date' && day.type !== 'datetime') throw bad(`The column ${days.column} cannot be a standard date filter because it is not a date column.`)
    const [from, to] = this.range(days)
    const found = (own ?? this.world.rows(kind)).filter((row) => {
      const at = String(row.get(day.field) ?? '').slice(0, 10)
      return (from === null || at >= from) && (to === null || (at !== '' && at <= to)) && passes(row)
    })
    for (const { sortColumn, sortOrder } of [...(sorts ?? [])].reverse()) {
      const column = columns[sortColumn]
      if (!column) throw bad(`The column ${sortColumn} specified for sorting is invalid.`)
      const read = readerOf(this.world, column)
      const way = sortOrder.toLowerCase() === 'desc' ? -1 : 1
      found.sort((a, b) => { const [x, y] = [read(a), read(b)]; return x === y ? 0 : (x === '' || (y !== '' && x < y) ? -1 : 1) * way })
    }
    return found
  }
  private range({ column, durationValue, startDate, endDate }: Metadata['standardDateFilter']): [string | null, string | null] {
    for (const [name, day] of [['start', startDate], ['end', endDate]] as const) if (day !== null && day !== undefined && (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day)))) throw bad(`The specified ${name} date of ${column} specified for the standard date filter is invalid.`)
    const today = this.world.now()
    const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10)
    const [year, month, date] = [today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()]
    const monday = date - ((today.getUTCDay() + 6) % 7)
    const quarter = month - (month % 3)
    const ranges: Record<string, [string | null, string | null]> = {
      CUSTOM: [startDate ?? null, endDate ?? null], TODAY: [day(year, month, date), day(year, month, date)], THIS_WEEK: [day(year, month, monday), day(year, month, monday + 6)], LAST_WEEK: [day(year, month, monday - 7), day(year, month, monday - 1)],
      THIS_MONTH: [day(year, month, 1), day(year, month + 1, 0)], LAST_MONTH: [day(year, month - 1, 1), day(year, month, 0)], NEXT_MONTH: [day(year, month + 1, 1), day(year, month + 2, 0)], THIS_FISCAL_QUARTER: [day(year, quarter, 1), day(year, quarter + 3, 0)], THIS_FISCAL_YEAR: [day(year, 0, 1), day(year, 11, 31)],
    }
    const found = ranges[durationValue]
    if (!found) throw bad(`The duration ${durationValue} specified for the standard date filter is invalid.`)
    return found
  }
  private test(columns: Readonly<Record<string, Column>>, { column: name, operator, value }: Filter): (row: Row) => boolean {
    const column = columns[name]
    if (!column) throw bad(`Specify a valid filterable column because ${name} is invalid.`)
    const isText = TEXTS.has(column.type)
    if (!['equals', 'notEqual', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', ...(isText ? ['contains', 'notContain', 'startsWith'] : [])].includes(operator)) throw bad(`Specify a valid condition because ${operator} is invalid.`)
    if (typeof value !== 'string') throw bad('The filter value has to be a text.')
    // "Manufacturing,Recreation" means one or the other, and "\"100,000\"" is one value
    const values = [...value.matchAll(/"([^"]*)"|([^,]+)/g)].map(([, quoted, bare]) => (quoted ?? bare)!.trim())
    const wanted = values.length === 0 ? [''] : values
    for (const one of wanted) {
      if (one === '') continue
      if ((column.type === 'date' || column.type === 'datetime') && !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\dZ)?$/.test(one)) throw bad("Filter the date in the correct format. Accepted formats are yyyy-MM-dd'T'HH:mm:ss'Z' and yyyy-MM-dd.")
      if (['currency', 'percent', 'double', 'int'].includes(column.type) && !/^-?[\d,]+(?:\.\d+)?$/.test(one)) throw bad(`The filter value ${one} is no number.`)
    }
    const read = readerOf(this.world, column)
    const same = (there: string | number, one: string): boolean => (one === '' ? there === '' : typeof there === 'number' ? there === Number(one.replaceAll(',', '')) : column.type === 'datetime' ? there.slice(0, one.length === 10 ? 10 : 19) === one.slice(0, 19).toLowerCase() : there === one.toLowerCase())
    const order = (there: string | number, one: string): number => (typeof there === 'number' ? there - Number(one.replaceAll(',', '')) : there < one.toLowerCase() ? -1 : there > one.toLowerCase() ? 1 : 0)
    return (row) => {
      const there = read(row)
      switch (operator) {
        case 'equals': return wanted.some((one) => same(there, one))
        case 'notEqual': return !wanted.some((one) => same(there, one))
        case 'contains': return wanted.some((one) => String(there).includes(one.toLowerCase()))
        case 'notContain': return !wanted.some((one) => String(there).includes(one.toLowerCase()))
        case 'startsWith': return wanted.some((one) => String(there).startsWith(one.toLowerCase()))
        case 'lessThan': return there !== '' && order(there, wanted[0]!) < 0
        case 'greaterThan': return there !== '' && order(there, wanted[0]!) > 0
        case 'lessOrEqual': return there !== '' && order(there, wanted[0]!) <= 0
        default: return there !== '' && order(there, wanted[0]!) >= 0
      }
    }
  }
  private cell(row: Row, { field, type, of }: Column): { label: string; value: unknown } {
    const value = row.get(field) ?? null
    if (of !== undefined) { const name = of === 'Id' ? value : (this.world.row(String(value))?.get('Name') ?? null); return { label: name === null ? '-' : String(name), value: row.get(of) ?? null } }
    if (value === null) return { label: '-', value: type === 'string' ? '' : null }
    const [first] = Object.keys(this.world.rates())
    const currency = Object.keys(this.world.rates()).length > 1 ? String(row.get('CurrencyIsoCode') ?? first) : null
    if (type === 'currency') return { label: money(value as number, currency ?? first!), value: { amount: value, currency } }
    if (type === 'percent') return { label: `${String(value)}%`, value }
    if (type === 'date') return { label: String(value).split('-').reverse().join('/'), value }
    if (type === 'datetime') return { label: new Date(String(value)).toLocaleString('en-GB', { timeZone: 'UTC' }), value: String(value).replace(/\.\d{3}Z$/, 'Z') }
    return { label: String(value), value }
  }
  private groupOf(row: Row, column: Column, step: string): { label: string; value: unknown; sort: string } {
    const { label, value } = this.cell(row, column)
    if (step === 'None' || value === null) return { label, value, sort: value === null ? '' : typeof value === 'string' && column.of ? label : String(value) }
    const [year = '', month = '', date = ''] = String(value).slice(0, 10).split('-')
    const first = Number(month) - ((Number(month) - 1) % 3)
    if (step === 'Month') return { label: new Date(`${year}-${month}-01`).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }), value: `${year}-${month}-01`, sort: `${year}-${month}` }
    if (step === 'Quarter') return { label: `Q${Math.ceil(Number(month) / 3)} CY${year}`, value: `${year}-${String(first).padStart(2, '0')}-01`, sort: `${year}-${first}` }
    if (step === 'Year') return { label: `CY${year}`, value: `${year}-01-01`, sort: year }
    return { label, value, sort: `${year}-${month}-${date}` }
  }
  private result(person: string, report: Report, given: Metadata, hasDetails: boolean): Record<string, unknown> {
    if (given.reportFormat === 'MULTI_BLOCK') throw new No(501, 'NOT_IMPLEMENTED', 'You’re requesting data for an unsupported report format.')
    const made = this.shownTo(person, report, given)
    if (made.detailColumns.length > 100) throw bad('Only a report with fewer than 100 columns can be run.')
    const { columns } = TYPES[report.kind]!
    const rows = this.picked(report, made)
    const currency = Object.keys(this.world.rates())[0]!
    const aggregates = (some: readonly Row[]) => made.aggregates.map((name) => {
      if (name === 'RowCount') return { label: String(some.length), value: some.length }
      const [how, column] = [name[0]!, columns[name.slice(2)]]
      if (!column || name[1] !== '!' || !'samx'.includes(how)) throw bad(`${name} is no summary of this report.`)
      const all = some.map((row) => this.amount(row, column.field)).filter((one) => one !== null)
      // it counts with whole cents, and not with the fractions of a computer
      const value = how === 's' ? Number(all.reduce((sum, one) => sum + one, 0).toFixed(4)) : all.length === 0 ? null : how === 'a' ? all.reduce((sum, one) => sum + one, 0) / all.length : how === 'm' ? all.reduce((a, b) => Math.min(a, b)) : all.reduce((a, b) => Math.max(a, b))
      return { label: value === null ? '-' : column.type === 'currency' ? money(value, currency) : String(value), value }
    })
    interface Group { key: string; label: string; value: unknown; groupings: Group[]; rows: Set<Row> }
    const grouped = (some: readonly Row[], by: readonly Grouped[], before = ''): Group[] => {
      const [first, ...others] = by
      if (!first) return []
      const all = new Map<string, { label: string; value: unknown; sort: string; rows: Row[] }>()
      for (const row of some) {
        const one = this.groupOf(row, columns[first.name]!, first.dateGranularity)
        const known = all.get(one.sort)
        if (known) known.rows.push(row)
        else all.set(one.sort, { ...one, rows: [row] })
      }
      return [...all.values()].sort((a, b) => (a.sort < b.sort ? -1 : 1)).map(({ label, value, rows: mine }, index) => ({ key: `${before}${index}`, label, value, groupings: grouped(mine, others, `${before}${index}_`), rows: new Set(mine) }))
    }
    const [down, across] = [grouped(rows, made.groupingsDown), grouped(rows, made.groupingsAcross)]
    const flat = (all: readonly Group[]): Group[] => all.flatMap((one) => [one, ...flat(one.groupings)])
    const total: Pick<Group, 'key' | 'rows' | 'groupings'> = { key: 'T', rows: new Set(rows), groupings: [] }
    const isLast = ({ key, groupings }: Pick<Group, 'key' | 'groupings'>, by: readonly Grouped[]) => (by.length === 0 ? key === 'T' : key !== 'T' && groupings.length === 0)
    let left = MOST_ROWS
    const factMap: Record<string, unknown> = {}
    for (const row of [...flat(down), total]) {
      for (const column of [...flat(across), total]) {
        const both = column === total ? [...row.rows] : row === total ? [...column.rows] : [...row.rows].filter((one) => column.rows.has(one))
        if (both.length === 0 && (row !== total || column !== total)) continue
        const shown = hasDetails && isLast(row, made.groupingsDown) && isLast(column, made.groupingsAcross) ? both.slice(0, left) : []
        left -= shown.length
        factMap[`${row.key}!${column.key}`] = { aggregates: aggregates(both), ...(hasDetails && { rows: shown.map((one) => ({ dataCells: made.detailColumns.map((name) => this.cell(one, columns[name]!)) })) }) }
      }
    }
    const said = (all: readonly Group[]): unknown[] => all.map(({ key, label, value, groupings }) => ({ key, label, value, groupings: said(groupings) }))
    return {
      attributes: { type: 'Report', reportId: made.id, reportName: made.name, describeUrl: `/services/data/v69.0/analytics/reports/${made.id}/describe`, instancesUrl: `/services/data/v69.0/analytics/reports/${made.id}/instances` },
      allData: !hasDetails || rows.length <= MOST_ROWS, hasExceededTabularRowLimit: hasDetails && rows.length > MOST_ROWS, hasDetailRows: hasDetails, factMap, groupingsDown: { groupings: said(down) }, groupingsAcross: { groupings: said(across) },
      reportMetadata: { ...made, hasDetailRows: hasDetails }, reportExtendedMetadata: this.titles(person, report, made),
    }
  }
}

/** "(1 OR 4) AND 2 AND 3": every filter is named, and AND and OR beside each other need brackets. */
function byRule(rule: string, holds: readonly boolean[]): boolean {
  const tokens = rule.toUpperCase().match(/\(|\)|AND|OR|NOT|\d+|\S/g) ?? []
  const wrong = () => bad('The filter logic is invalid.')
  const named = new Set<number>()
  let at = 0
  const one = (): boolean => {
    const token = tokens[at++]
    if (token === 'NOT') return !one()
    if (token === '(') {
      const inside = all()
      if (tokens[at++] !== ')') throw wrong()
      return inside
    }
    const number = Number(token)
    if (!Number.isInteger(number) || number < 1 || number > holds.length) throw wrong()
    named.add(number)
    return holds[number - 1]!
  }
  const all = (): boolean => {
    let value = one()
    const word = tokens[at]
    while (tokens[at] === 'AND' || tokens[at] === 'OR') {
      if (tokens[at++] !== word) throw wrong()
      const next = one()
      value = word === 'AND' ? value && next : value || next
    }
    return value
  }
  const value = all()
  if (at !== tokens.length || named.size !== holds.length) throw wrong()
  return value
}
