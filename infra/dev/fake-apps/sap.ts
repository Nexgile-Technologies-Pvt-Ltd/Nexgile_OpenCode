/**
 * A made-up SAP S/4HANA (CNX-9, #2017): business partners, orders to suppliers, goods, stock, invoices of suppliers, orders of customers and invoices
 * to them, over the OData services that SAP describes. Orders to suppliers are there twice, as in most systems of today: over the new service of version
 * 4 and the one of before.
 *
 * What goes wrong with a real one goes wrong here too. A change needs a token and the cookies of the same session, and a session ends. A record that
 * two people change has a version. An amount has the places of its currency. An invoice that does not add up is not posted, and **one that is there
 * already is posted a second time**, because SAP takes it unless a company has asked for a check. So the state shows every document that was made.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { randomBytes } from 'node:crypto'
import { BadCommand, basicOf, isRecord, jsonOf, mediaType, onlyFields, textIn, type Answer, type AppCall, type AppService, type Around, type Input } from './core.ts'
import { deskToken, maybeText } from './desk.ts'
import { currencyIn, filterOf, No, readBody, shown, sorted, versionOf, wantedOf, type Wanted } from './sap/odata.ts'
import { applied, describedOf } from './sap/description.ts'
import { type OwnService, readServices, rowsFrom } from './sap/own-services.ts'
import { CURRENCIES, isNew as isNewOfSap, keptIn, MATERIALS, placesOf, type Row, SERVICES as SERVICES_OF_SAP, START, type Table, TABLES as TABLES_OF_SAP, TAXES } from './sap/tables.ts'

export const DEV_SAP = { host: 'my000000-api.s4hana.ondemand.com', client: '100', user: 'NEXGILE_AGENTS' } as const
const HOST = DEV_SAP.host
/** The users of this system: one for programs, and one each for two people. Vera may look at everything and change nothing. */
const USERS: ReadonlyArray<{ name: string; key: string; readsOnly?: true }> = [{ name: DEV_SAP.user, key: 'adam' }, { name: 'MIA', key: 'mia' }, { name: 'VICTOR', key: 'victor', readsOnly: true }]
/** `rdisp/plugin_auto_logout`: a session that nobody uses ends. */
const SESSION_MS = 30 * 60_000
/** A server gives so many rows at once, whatever is asked for. */
const MOST_ROWS = 100
const PERIODS = [2026, 2027, 2028]
const HUB = 'https://api.sap.com'
const NOTES = 'https://userapps.support.sap.com/sap/support/knowledge/en'

interface Kept { row: Row; version: number }
interface Session { user: string; token: string; until: number }
type User = (typeof USERS)[number]

const zeros = (digits: number, count: number): string => String(count).padStart(digits, '0')
/** An amount or a quantity in thousandths, so that nothing is lost while it is added up. */
const units = (text: unknown): bigint => {
  const [, sign, whole, part = ''] = /^(-?)(\d+)(?:\.(\d{1,3}))?$/.exec(String(text)) ?? []
  return whole === undefined ? 0n : BigInt(`${sign}${whole}${part.padEnd(3, '0')}`)
}
const asText = (value: bigint): string => { const digits = String(value < 0n ? -value : value).padStart(4, '0'); return `${value < 0n ? '-' : ''}${digits.slice(0, -3)}.${digits.slice(-3)}`.replace(/\.?0+$/, '') }
const sum = (values: readonly bigint[]): bigint => values.reduce((all, one) => all + one, 0n)
const business = (code: string, message: string, target?: string) => new No(400, code, message, [{ code, message, ...(target !== undefined && { target }) }])

export function createSap(around: Around): AppService {
  const { now } = around
  let sets: Map<string, Map<string, Kept>>
  let sessions: Map<string, Session>
  /** `NEXGILE_AGENTS/API_SALES_ORDER_SRV`, or with `*` for everybody: switched off, or not given to this user. */
  let closed: Set<string>
  let ended: Set<string>
  /** Those that the check of invoices has blocked itself. The service does not show it. */
  let blocked: Map<string, string>
  let printed: Set<string>
  /** The services that the company has made, and what each of two people may see of them. */
  let own: Map<string, OwnService>
  let tables: Readonly<Record<string, Table>>
  let services: Readonly<Record<string, string>>
  let sights: Array<{ user: string; set: string; field: string; values: string[] }>
  let counts: { invoice: number; goods: number; sale: number; order: number }
  let released: string[]

  const today = () => now().toISOString().slice(0, 10)
  const moment = () => now().toISOString().replace(/\.\d{3}Z$/, 'Z')
  const isNew = (service: string): boolean => own.get(service)?.version === 4 || isNewOfSap(service)
  const keyOf = (set: string, row: Row): string => tables[set]!.keys.map(name => String(row[name] ?? '')).join('/')
  const rowsOf = (set: string): Map<string, Kept> => { const kept = keptIn(set); if (!sets.has(kept)) sets.set(kept, new Map()); return sets.get(kept)! }
  const all = (set: string): Row[] => [...rowsOf(set).values()].map(({ row }) => row)
  const put = (set: string, row: Row): Row => { rowsOf(set).set(keyOf(keptIn(set), row), { row, version: around.next() }); return row }
  const find = (set: string, ...keys: string[]): Kept | undefined => rowsOf(set).get(keys.join('/'))
  const renew = (kept: Kept, values: Row): void => { Object.assign(kept.row, values); kept.version = around.next() }
  const below = (table: Table, row: Row, link: string): Row[] => { const { set, by } = table.links![link]!; return all(set).filter(one => by.every(name => one[name] === row[name])) }

  function reset(): void {
    own = new Map(); tables = TABLES_OF_SAP; services = SERVICES_OF_SAP; sights = []
    sets = new Map(); sessions = new Map(); closed = new Set(); ended = new Set(); blocked = new Map(); released = []
    printed = new Set(['90000001'])
    counts = { invoice: 5105600200, goods: 4900000000, sale: 2, order: 4500000003 }
    for (const [set, rows] of Object.entries(START)) for (const row of rows) put(set, { ...row })
  }

  // ── Who asks, and with what ─────────────────────────────────────────────────────────────

  const refusal = (service: string, { status, code, message, details }: No): Answer => ({
    status,
    body: {
      error: isNew(service)
        ? { code, message, ...(details.length > 0 && { details }), '@SAP__common.Application': { ComponentId: 'XX-XX', ServiceRepository: 'SRVD_A2X' } }
        : { code, message: { lang: 'en', value: message }, innererror: { transactionid: randomBytes(16).toString('hex').toUpperCase(), errordetails: details.map(one => ({ ...one, propertyref: '', severity: 'error', transition: false, target: one.target ?? '' })) } },
    },
  })
  /** The page of the server itself, before any service has seen the call. */
  const page = (status: number, title: string, headers: Record<string, string> = {}): Answer => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body: `<html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>` })

  function userOf({ headers, query }: AppCall): User | null {
    const given = basicOf(headers.authorization)
    const client = headers['sap-client'] ?? query.get('sap-client')
    const user = USERS.find(({ name, key }) => name === given?.user.toUpperCase() && deskToken('sap', key) === given.password)
    return user !== undefined && client === DEV_SAP.client && !ended.has(user.name) ? user : null
  }
  const cookieOf = ({ headers }: AppCall): string | undefined => /(?:^|;\s*)SAP_SESSIONID_S4H_100=([^;]+)/.exec(headers.cookie ?? '')?.[1]

  /** The token belongs to one session of one user, and holds as long as it does. */
  function fetched(user: User): Record<string, string> {
    const [id, token] = [randomBytes(24).toString('base64url'), `${randomBytes(16).toString('base64url')}==`]
    for (const [one, { until }] of sessions) if (until <= now().getTime()) sessions.delete(one)
    sessions.set(id, { user: user.name, token, until: now().getTime() + SESSION_MS })
    return { 'x-csrf-token': token, 'set-cookie': `SAP_SESSIONID_S4H_100=${id}; path=/; secure; HttpOnly` }
  }
  function isGuarded(call: AppCall, user: User): boolean {
    const session = sessions.get(cookieOf(call) ?? '')
    if (session === undefined || session.user !== user.name || session.until <= now().getTime() || call.headers['x-csrf-token'] !== session.token) return false
    session.until = now().getTime() + SESSION_MS
    return true
  }

  // ── Reading ─────────────────────────────────────────────────────────────────────────────

  function shownRow(set: string, { row, version }: Kept, wanted: Wanted, isExact: boolean): Record<string, unknown> {
    const table = tables[set]!
    const isV4 = isNew(table.service)
    const place = `${around.at(HOST)}${services[table.service]}/${set}(${table.keys.map(name => `${table.keys.length > 1 ? `${name}=` : ''}'${encodeURIComponent(String(row[name] ?? ''))}'`).join(',')})`
    const fields = Object.entries(table.fields).filter(([name]) => wanted.fields === null || wanted.fields.has(name)).map(([name, kind]) => [name, shown(kind, row[name], currencyIn(row), isV4, isExact)])
    const links = Object.entries(table.links ?? {}).filter(([name]) => wanted.open.has(name) || (!isV4 && (wanted.fields === null || wanted.fields.has(name)))).map(([name, { set: inner, one }]) => {
      const open = wanted.open.get(name)
      if (open === undefined) return [name, { __deferred: { uri: `${place}/${name}` } }]
      const rows = below(table, row, name).map(found => shownRow(inner, { row: found, version: 0 }, open, isExact))
      return [name, one ? (rows[0] ?? null) : isV4 ? rows : { results: rows }]
    })
    return {
      ...(isV4 ? { '@odata.etag': versionOf(version) } : { __metadata: { id: place, uri: place, type: `${table.service}.${set}Type`, ...(table.hasVersion && { etag: versionOf(version) }) } }),
      ...Object.fromEntries(fields), ...Object.fromEntries(links),
    }
  }

  const KNOWN = ['$filter', '$select', '$expand', '$orderby', '$top', '$skip', '$format', '$skiptoken', '$inlinecount', '$count', '$apply', 'sap-client']
  function read({ path, query, headers, pageSize }: AppCall, service: string, inner: string, user: User): Answer {
    const v4 = isNew(service)
    const of = Object.entries(tables).filter(([, table]) => table.service === service)
    if (inner === '/$metadata') return { status: 200, headers: { 'content-type': 'application/xml' }, body: describedOf(service, of, v4) }
    /** What this user may see of a set. */
    const seen = (set: string): Row[] => sights.filter(one => one.user === user.name && one.set === set).reduce((rows, { field, values }) => rows.filter(row => values.includes(String(row[field] ?? ''))), all(set))
    const meant = (set: string, filter: string | null): Row[] => {
      const needed = Object.entries(tables[set]!.fields).filter(([name, kind]) => typeof kind === 'object' && kind.needed === true && !new RegExp(`\\b${name}\\b`).test(filter ?? '')).map(([name]) => name)
      if (needed.length > 0) throw new No(400, '/IWBEP/CM_MGW_RT/176', `Required filter properties are missing: ${needed.join(', ')}`)
      return filter === null ? seen(set) : seen(set).filter(filterOf(tables, tables[set]!, filter, v4, below))
    }
    const counted = /^\/(\w+)\/\$count$/.exec(inner)?.[1]
    if (counted !== undefined) {
      const { set } = placeIn(service, `/${counted}`)
      if (tables[set]!.counts === false) throw new No(501, '/IWBEP/CM_MGW_RT/021', `$count is not supported for ${set}`)
      return { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: String(meant(set, query.get('$filter')).length) }
    }
    if (!/json/.test(headers.accept ?? '') && query.get('$format') !== 'json') return { status: 200, headers: { 'content-type': 'application/atom+xml' }, body: '<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"/>' }
    const unknown = [...query.keys()].find(name => !KNOWN.includes(name))
    if (unknown !== undefined) throw new No(400, '/IWBEP/CM_MGW_RT/002', `Unknown query option ${unknown}`)
    if (inner === '/' || inner === '') {
      const names = of.map(([name]) => name)
      return { status: 200, body: v4 ? { '@odata.context': '$metadata', value: names.map(name => ({ name, url: name })) } : { d: { EntitySets: names } } }
    }
    const { set, key } = placeIn(service, inner)
    const table = tables[set]!
    const isExact = /IEEE754Compatible=true/i.test(headers.accept ?? '')
    const wanted = wantedOf(tables, table, query.get('$select'), query.get('$expand'))
    if (key !== null) {
      const kept = there(set, key)
      const body = shownRow(set, kept, wanted, isExact)
      return { status: 200, body: v4 ? body : { d: body } }
    }
    const [filter, order, top] = [query.get('$filter'), query.get('$orderby'), query.get('$top')]
    for (const name of ['$top', '$skip']) if (query.has(name) && !/^\d{1,9}$/.test(query.get(name)!)) throw new No(400, '/IWBEP/CM_MGW_RT/002', `Invalid value for ${name}`)
    if (query.has(v4 ? '$inlinecount' : '$count')) throw new No(400, '/IWBEP/CM_MGW_RT/002', `${v4 ? '$inlinecount is one of version 2' : '$count is a part of the address'}`)
    const isCounted = query.get('$inlinecount') === 'allpages' || query.get('$count') === 'true'
    const most = own.has(service) ? (table.page ?? Number.POSITIVE_INFINITY) : MOST_ROWS
    if (query.has('$apply')) {
      if (!v4) throw new No(501, '/IWBEP/CM_MGW_RT/021', 'The query option $apply is not one of version 2')
      if (filter !== null || order !== null || top !== null) throw new No(400, '/IWBEP/CM_V4_MED/003', '$apply stands alone here')
      const apply = applied(table, query.get('$apply')!)
      const groups = apply.rows(meant(set, apply.filter), isExact)
      const at = Number(query.get('$skiptoken') ?? 0)
      return { status: 200, body: { '@odata.context': `$metadata#${set}`, value: groups.slice(at, at + most), ...(groups.length > at + most && { '@odata.nextLink': `${set}?$skiptoken=${at + most}` }) } }
    }
    let rows = meant(set, filter)
    const count = rows.length
    if (order !== null) rows = sorted(tables, table, rows, order, below)
    // without an order, a table of SAP gives its rows in any one
    else if (own.has(service)) rows = [...rows].reverse()
    rows = rows.slice(Number(query.get('$skip') ?? 0))
    if (top !== null) rows = rows.slice(0, Number(top))
    const [from, size] = [Number(query.get('$skiptoken') ?? 0), Math.min(most, pageSize ?? most)]
    const shownRows = rows.slice(from, from + size).map(row => shownRow(set, rowsOf(set).get(keyOf(keptIn(set), row))!, wanted, isExact))
    const more = new URLSearchParams(query)
    more.set('$skiptoken', String(from + size))
    const next = rows.length > from + size ? `${around.at(HOST)}${path}?${more}` : null
    return { status: 200, body: v4 ? { '@odata.context': `$metadata#${set}`, ...(isCounted && { '@odata.count': count }), value: shownRows, ...(next !== null && { '@odata.nextLink': next }) } : { d: { ...(isCounted && { __count: String(count) }), results: shownRows, ...(next !== null && { __next: next }) } } }
  }

  /** `/A_SalesOrder('1')` and `/A_SupplierInvoice(SupplierInvoice='5105600101',FiscalYear='2027')`. */
  function placeIn(service: string, path: string): { set: string; key: string | null } {
    const [, set = '', key] = /^\/(\w+)(?:\((.*)\))?$/.exec(path) ?? []
    const table = Object.hasOwn(tables, set) ? tables[set]! : undefined
    if (table?.service !== service) throw new No(404, '/IWBEP/CM_MGW_RT/020', `Resource not found for segment '${set || path.slice(1, 60)}'`)
    if (key === undefined) return { set, key: null }
    const values = new Map([...key.matchAll(/(?:(\w+)=)?'((?:[^']|'')*)'/g)].map(([, name = table.keys[0]!, value]) => [name, value!.replaceAll("''", "'")]))
    if (values.size !== table.keys.length || table.keys.some(name => !values.has(name))) throw new No(400, '005056A509B11EE1B9A8FEC11C21578E', `Invalid key predicate for ${set}`)
    return { set, key: table.keys.map(name => values.get(name)).join('/') }
  }
  function there(set: string, key: string): Kept {
    const kept = rowsOf(set).get(key)
    if (!kept) throw new No(404, '/IWBEP/CM_MGW_RT/020', `Resource not found for segment '${set}'`)
    return kept
  }
  function hasVersion({ headers }: AppCall, kept: Kept): void {
    const said = headers['if-match']
    if (said === undefined) throw new No(428, '/IWBEP/CM_MGW_RT/042', 'Precondition required: send the ETag of the record with If-Match')
    if (said !== '*' && said !== versionOf(kept.version)) throw new No(412, '/IWBEP/CM_MGW_RT/042', 'Precondition failed: somebody has changed the record')
  }

  // ── What a change does ──────────────────────────────────────────────────────────────────

  const fits = (row: Row, name: string): void => {
    const [, part = ''] = String(row[name] ?? '').split('.')
    if (part.replace(/0+$/, '').length > placesOf(currencyIn(row))) throw business('/IWBEP/CX_SD_GEN_DPC_BUSINS', `Amount ${String(row[name])} has too many decimal places for currency ${currencyIn(row)}`, name)
  }
  const isOpen = (day: unknown): void => { if (!PERIODS.includes(Number(String(day).slice(0, 4)))) throw business('F5/201', `Posting period ${String(day).slice(5, 7)} ${String(day).slice(0, 4)} is not open`, 'PostingDate') }
  const itemOf = (order: unknown, item: unknown): Kept => {
    const kept = find('A_PurchaseOrderItem', String(order), zeros(5, Number(item)))
    if (!kept) throw business('ME/083', `Purchase order ${String(order)} item ${String(item)} does not exist`)
    return kept
  }
  const came = (order: unknown, item: unknown): bigint => sum(all('A_MaterialDocumentItem').filter(one => one.PurchaseOrder === order && Number(one.PurchaseOrderItem) === Number(item)).map(one => (one.GoodsMovementType === '102' ? -1n : 1n) * units(one.QuantityInEntryUnit)))

  function postInvoice(body: unknown, user: User): Row {
    const { row, below: parts } = readBody('A_SupplierInvoice', body)
    const [items = [], accounts = [], taxes = []] = ['to_SuplrInvcItemPurOrdRef', 'to_SupplierInvoiceItemGLAcct', 'to_SupplierInvoiceTax'].map(name => (parts.get(name) ?? []).map(one => one.row))
    const isParked = row.SupplierInvoiceStatus === 'A'
    if (!isParked && ![undefined, '', '5'].includes(row.SupplierInvoiceStatus as string)) throw business('M8/001', `Status ${String(row.SupplierInvoiceStatus)} cannot be set`, 'SupplierInvoiceStatus')
    for (const name of ['CompanyCode', 'InvoicingParty', 'DocumentDate', 'PostingDate', 'DocumentCurrency', 'InvoiceGrossAmount']) if (!row[name]) throw business('M8/801', `Enter a value for ${name}`, name)
    if (row.CompanyCode !== '1010') throw business('F5/800', `Company code ${String(row.CompanyCode)} does not exist`, 'CompanyCode')
    const supplier = all('A_BusinessPartner').find(one => one.Supplier === row.InvoicingParty)
    if (!supplier) throw business('F5/102', `Supplier ${String(row.InvoicingParty)} is not defined in company code 1010`, 'InvoicingParty')
    if (!CURRENCIES.includes(String(row.DocumentCurrency))) throw business('E!/008', `Currency ${String(row.DocumentCurrency)} is not defined`, 'DocumentCurrency')
    isOpen(row.PostingDate)
    if (row.SupplierInvoiceIsCreditMemo !== undefined && !['', 'X'].includes(String(row.SupplierInvoiceIsCreditMemo))) throw business('M8/001', 'SupplierInvoiceIsCreditMemo is X or empty')
    fits(row, 'InvoiceGrossAmount')
    for (const one of [...items, ...accounts, ...taxes]) {
      if (one.DocumentCurrency !== row.DocumentCurrency) throw business('M8/302', 'All items have the currency of the invoice', 'DocumentCurrency')
      fits(one, one.TaxAmount === undefined ? 'SupplierInvoiceItemAmount' : 'TaxAmount')
      if (one.TaxCode !== undefined && !Object.hasOwn(TAXES, String(one.TaxCode))) throw business('FF/713', `Tax code ${String(one.TaxCode)} does not exist`, 'TaxCode')
    }
    for (const one of items) {
      const { row: ordered } = itemOf(one.PurchaseOrder, one.PurchaseOrderItem)
      if (one.PurchaseOrderQuantityUnit !== ordered.PurchaseOrderQuantityUnit) throw business('M8/096', `Unit ${String(one.PurchaseOrderQuantityUnit)} is not the one of the order (${String(ordered.PurchaseOrderQuantityUnit)})`)
      if (find('A_PurchaseOrder', String(one.PurchaseOrder))!.row.DocumentCurrency !== row.DocumentCurrency) throw business('M8/302', `The order ${String(one.PurchaseOrder)} has another currency`)
    }
    for (const { DebitCreditCode: side, GLAccount: account } of accounts) {
      if (!['S', 'H'].includes(String(side))) throw business('F5/001', 'Enter a debit or credit sign (S or H)', 'DebitCreditCode')
      if (!account) throw business('M8/801', 'Enter a value for GLAccount', 'GLAccount')
    }
    const net = (one: Row) => units(one.SupplierInvoiceItemAmount) * (one.DebitCreditCode !== undefined && (one.DebitCreditCode === 'H') !== (row.SupplierInvoiceIsCreditMemo === 'X') ? -1n : 1n)
    // a tax is rounded to the smallest coin of its currency
    const coin = 10n ** BigInt(3 - placesOf(String(row.DocumentCurrency)))
    const worked = [...new Set([...items, ...accounts].map(one => String(one.TaxCode ?? 'V0')))].map(code => {
      const exact = sum([...items, ...accounts].filter(one => String(one.TaxCode ?? 'V0') === code).map(net)) * BigInt(TAXES[code]!)
      return { TaxCode: code, TaxAmount: asText(((exact + (50n * coin)) / (100n * coin)) * coin) }
    })
    const all_taxes = row.TaxIsCalculatedAutomatically === true ? worked.filter(one => one.TaxCode !== 'V0') : taxes
    const rest = units(row.InvoiceGrossAmount) - sum([...items, ...accounts].map(net)) - sum(all_taxes.map(one => units(one.TaxAmount)))
    if (!isParked && rest !== 0n) throw business('M8/534', `Balance not zero: ${asText(rest)} ${String(row.DocumentCurrency)}`)
    // a line that does not fit its order blocks the payment by itself
    const differs = items.some(one => {
      const { row: ordered } = itemOf(one.PurchaseOrder, one.PurchaseOrderItem)
      const wanted = ordered.InvoiceIsGoodsReceiptBased === true || ordered.GoodsReceiptIsExpected === true ? came(one.PurchaseOrder, one.PurchaseOrderItem) : units(ordered.OrderQuantity)
      return units(one.QuantityInPurchaseOrderUnit) > wanted || units(one.SupplierInvoiceItemAmount) * units(ordered.NetPriceQuantity) > units(ordered.NetPriceAmount) * units(one.QuantityInPurchaseOrderUnit)
    })
    const key = { SupplierInvoice: String(++counts.invoice), FiscalYear: String(row.PostingDate).slice(0, 4) }
    if (!isParked && differs) blocked.set(`${key.SupplierInvoice}/${key.FiscalYear}`, 'does not fit its order')
    items.forEach((one, at) => put('A_SuplrInvcItemPurOrdRef', { ...one, ...key, SupplierInvoiceItem: zeros(6, at + 1), PurchaseOrderItem: zeros(5, Number(one.PurchaseOrderItem)), Plant: '1010' }))
    accounts.forEach((one, at) => put('A_SupplierInvoiceItemGLAcct', { ...one, ...key, SupplierInvoiceItem: zeros(4, at + 1) }))
    all_taxes.forEach((one, at) => put('A_SupplierInvoiceTax', { ...one, ...key, SupplierInvoiceTaxCounter: zeros(6, at + 1), DocumentCurrency: row.DocumentCurrency! }))
    void user
    return put('A_SupplierInvoice', { PaymentTerms: '0001', PaymentBlockingReason: '', PaymentReference: '', DocumentHeaderText: '', DueCalculationBaseDate: row.DocumentDate!, SupplierInvoiceIsCreditMemo: '', ...row, ...key, SupplierInvoiceStatus: isParked ? 'A' : '5', ReverseDocument: '', ReverseDocumentFiscalYear: '0000', IsReversal: false, IsReversed: false })
  }

  /** The parameters of a function, with quotes around a text as they are written in an address. */
  function parameters({ query }: AppCall, kinds: Readonly<Record<string, 'text' | 'day' | 'yes'>>, needed: readonly string[]): Record<string, string> {
    for (const name of query.keys()) if (!Object.hasOwn(kinds, name) && !KNOWN.includes(name)) throw new No(400, '/IWBEP/CM_MGW_RT/002', `Unknown parameter ${name}`)
    return Object.fromEntries(Object.entries(kinds).flatMap(([name, kind]) => {
      const text = query.get(name)
      if (text === null) { if (needed.includes(name)) throw new No(400, '/IWBEP/CM_MGW_RT/002', `Parameter ${name} is missing`); return [] }
      const [, value] = (kind === 'text' ? /^'((?:[^']|'')*)'$/ : kind === 'day' ? /^datetime'(\d{4}-\d\d-\d\d)T00:00:00'$/ : /^(true|false)$/).exec(text) ?? []
      if (value === undefined) throw new No(400, '005056A509B11EE1B9A8FEC11C21578E', `Invalid value ${text.slice(0, 60)} for parameter ${name}`)
      return [[name, value]]
    }))
  }
  function cancelInvoice(call: AppCall): Record<string, unknown> {
    const { SupplierInvoice: invoice, FiscalYear: year, ReversalReason: reason, PostingDate: day } = parameters(call, { SupplierInvoice: 'text', FiscalYear: 'text', ReversalReason: 'text', PostingDate: 'day' }, ['SupplierInvoice', 'FiscalYear', 'ReversalReason']) as Record<string, string>
    const kept = there('A_SupplierInvoice', `${invoice}/${year}`)
    hasVersion(call, kept)
    if (kept.row.IsReversed === true || kept.row.IsReversal === true) throw business('M8/405', `Invoice document ${invoice} ${year} has already been cancelled`)
    if (kept.row.SupplierInvoiceStatus !== '5') throw business('M8/406', `Invoice document ${invoice} ${year} is not posted`)
    if (!['01', '02'].includes(reason!)) throw business('F5/800', `Reversal reason ${reason} is not defined`)
    isOpen(day ?? today())
    const by = { SupplierInvoice: String(++counts.invoice), FiscalYear: String(day ?? today()).slice(0, 4) }
    put('A_SupplierInvoice', { ...kept.row, ...by, SupplierInvoiceIsCreditMemo: kept.row.SupplierInvoiceIsCreditMemo === 'X' ? '' : 'X', PostingDate: day ?? today(), IsReversal: true, ReverseDocument: invoice!, ReverseDocumentFiscalYear: year! })
    renew(kept, { IsReversed: true, ReverseDocument: by.SupplierInvoice, ReverseDocumentFiscalYear: by.FiscalYear })
    return { Cancel: { __metadata: { type: 'API_SUPPLIERINVOICE_PROCESS_SRV.CancelInvoiceExportParameters' }, ReverseDocument: by.SupplierInvoice, FiscalYear: by.FiscalYear, Success: true } }
  }
  function releaseInvoice(call: AppCall): Record<string, unknown> {
    const { SupplierInvoice: invoice, FiscalYear: year } = parameters(call, { SupplierInvoice: 'text', FiscalYear: 'text', DiscountDaysHaveToBeShifted: 'yes' }, ['SupplierInvoice', 'FiscalYear', 'DiscountDaysHaveToBeShifted']) as Record<string, string>
    const kept = there('A_SupplierInvoice', `${invoice}/${year}`)
    hasVersion(call, kept)
    const isDone = blocked.delete(`${invoice}/${year}`)
    if (isDone) released.push(`${invoice}/${year}`)
    return { Release: { __metadata: { type: 'API_SUPPLIERINVOICE_PROCESS_SRV.ReleaseInvoiceExportParameters' }, Success: isDone } }
  }

  const stockOf = (item: Row, plus: bigint): void => {
    const key = [item.Material, item.Plant, item.StorageLocation, '', '', '', '0', '', '0', '', '01'].map(String)
    const kept = find('A_MatlStkInAcctMod', ...key)
    if (kept) renew(kept, { MatlWrhsStkQtyInMatlBaseUnit: asText(units(kept.row.MatlWrhsStkQtyInMatlBaseUnit) + plus) })
  }
  const goodsNumber = (): string => String(counts.goods++)
  function postGoods(body: unknown, user: User): Row {
    const { row, below: parts } = readBody('A_MaterialDocumentHeader', body)
    if (row.GoodsMovementCode !== '01') throw business('M7/001', 'Only goods receipts for orders (01) are played here', 'GoodsMovementCode')
    if (!row.PostingDate || !row.DocumentDate) throw business('M7/018', 'Enter the posting date and the document date')
    isOpen(row.PostingDate)
    const lines = (parts.get('to_MaterialDocumentItem') ?? []).map(one => one.row)
    if (lines.length === 0) throw business('M7/002', 'The document has no items')
    const ready = lines.map(line => {
      if (line.GoodsMovementType !== '101' || line.GoodsMovementRefDocType !== 'B') throw business('M7/003', 'A receipt for an order has the movement type 101 and the reference B')
      const { row: ordered } = itemOf(line.PurchaseOrder, line.PurchaseOrderItem)
      if (ordered.PurchasingDocumentDeletionCode !== '' || ordered.GoodsReceiptIsExpected !== true) throw business('M7/036', `No goods receipt is possible for purchase order ${String(line.PurchaseOrder)} ${String(ordered.PurchaseOrderItem)}`)
      if (line.Material !== undefined && line.Material !== ordered.Material) throw business('M7/035', `Material ${String(line.Material)} is not the one of the order`, 'Material')
      if (line.EntryUnit !== ordered.PurchaseOrderQuantityUnit) throw business('M3/070', `Unit ${String(line.EntryUnit)} is not maintained for the material`, 'EntryUnit')
      const quantity = units(line.QuantityInEntryUnit)
      const over = came(line.PurchaseOrder, line.PurchaseOrderItem) + quantity - units(ordered.OrderQuantity)
      if (quantity <= 0n) throw business('M7/004', 'Enter a quantity', 'QuantityInEntryUnit')
      if (over > 0n) throw business('M7/022', `PU Ordered quantity exceeded by ${asText(over)} ${String(line.EntryUnit)} : ${String(ordered.Material)} ${String(ordered.Plant)}`, 'QuantityInEntryUnit')
      return { line, ordered }
    })
    const key = { MaterialDocumentYear: String(row.PostingDate).slice(0, 4), MaterialDocument: goodsNumber() }
    ready.forEach(({ line, ordered }, at) => {
      const item = put('A_MaterialDocumentItem', { Batch: '', MaterialDocumentItemText: '', Customer: '', ...line, ...key, MaterialDocumentItem: String(at + 1), Material: ordered.Material!, Plant: line.Plant ?? ordered.Plant!, StorageLocation: line.StorageLocation ?? ordered.StorageLocation!, PurchaseOrderItem: zeros(5, Number(line.PurchaseOrderItem)), Supplier: find('A_PurchaseOrder', String(line.PurchaseOrder))!.row.Supplier!, InventoryStockType: '01', GoodsMovementIsCancelled: false, ReversedMaterialDocument: '', ReversedMaterialDocumentYear: '0000' })
      stockOf(item, units(line.QuantityInEntryUnit))
      if (line.IsCompletelyDelivered === true || came(line.PurchaseOrder, line.PurchaseOrderItem) === units(ordered.OrderQuantity)) renew(itemOf(line.PurchaseOrder, line.PurchaseOrderItem), { IsCompletelyDelivered: true })
    })
    return put('A_MaterialDocumentHeader', { MaterialDocumentHeaderText: '', ReferenceDocument: '', ...row, ...key, CreationDate: today(), CreatedByUser: user.name })
  }
  function cancelGoods(call: AppCall, user: User): Row {
    const { MaterialDocument: document, MaterialDocumentYear: year, PostingDate: day } = parameters(call, { MaterialDocumentYear: 'text', MaterialDocument: 'text', PostingDate: 'day' }, ['MaterialDocumentYear', 'MaterialDocument']) as Record<string, string>
    const { row } = there('A_MaterialDocumentHeader', `${year}/${document}`)
    const items = [...rowsOf('A_MaterialDocumentItem').values()].filter(({ row: one }) => one.MaterialDocument === document && one.MaterialDocumentYear === year)
    if (items.some(({ row: one }) => one.GoodsMovementIsCancelled === true || one.GoodsMovementType === '102')) throw business('M7/079', `Material document ${document} ${year} has already been cancelled`)
    isOpen(day ?? today())
    const key = { MaterialDocumentYear: (day ?? today()).slice(0, 4), MaterialDocument: goodsNumber() }
    for (const kept of items) {
      put('A_MaterialDocumentItem', { ...kept.row, ...key, GoodsMovementType: '102', ReversedMaterialDocument: document!, ReversedMaterialDocumentYear: year! })
      renew(kept, { GoodsMovementIsCancelled: true })
      stockOf(kept.row, -units(kept.row.QuantityInEntryUnit))
      renew(itemOf(kept.row.PurchaseOrder, kept.row.PurchaseOrderItem), { IsCompletelyDelivered: false })
    }
    return put('A_MaterialDocumentHeader', { ...row, ...key, PostingDate: day ?? today(), CreationDate: today(), CreatedByUser: user.name })
  }

  function makeSale(body: unknown, user: User): Row {
    const { row, below: parts } = readBody('A_SalesOrder', body)
    for (const name of ['SalesOrder', 'TotalNetAmount', 'OverallSDProcessStatus', 'CreationDate', 'LastChangeDateTime']) if (row[name] !== undefined) throw business('V1/000', `${name} is for display only`, name)
    if (!['OR', 'QT'].includes(String(row.SalesOrderType))) throw business('V1/312', `Sales document type ${String(row.SalesOrderType)} is not defined`, 'SalesOrderType')
    if ([row.SalesOrganization, row.DistributionChannel, row.OrganizationDivision].join('/') !== '1010/10/00') throw business('V1/303', `Sales area ${[row.SalesOrganization, row.DistributionChannel, row.OrganizationDivision].join(' ')} is not defined`)
    const customer = all('A_BusinessPartner').find(one => one.Customer === row.SoldToParty && row.SoldToParty !== '')
    if (!customer) throw business('VP/199', `Sold-to party ${String(row.SoldToParty)} not maintained for sales area 1010 10 00`, 'SoldToParty')
    const order = String(counts.sale + 1)
    const lines = (parts.get('to_Item') ?? []).map(({ row: line }, at): Row => {
      const material = line.Material ?? (line.MaterialByCustomer === 'KW-1' ? '000000000000004711' : undefined)
      const known = MATERIALS[String(material)]
      if (!known) throw business('V1/309', `Material ${String(material ?? '')} is not defined for sales org.1010, distr.chan.10, language EN`, 'Material')
      if (line.RequestedQuantityUnit !== known.unit) throw business('V1/384', `Sales unit ${String(line.RequestedQuantityUnit)} is not defined for item ${(at + 1) * 10}`, 'RequestedQuantityUnit')
      return { MaterialByCustomer: '', ProductionPlant: '1010', SalesOrderItemText: known.text, ...line, SalesOrder: order, SalesOrderItem: String((at + 1) * 10), Material: String(material), TransactionCurrency: known.currency, NetAmount: asText((units(line.RequestedQuantity) * units(known.price)) / 1000n), ConfdDelivQtyInOrderQtyUnit: line.RequestedQuantity!, SalesDocumentRjcnReason: '', DeliveryStatus: 'A' }
    })
    counts.sale++
    for (const line of lines) put('A_SalesOrderItem', line)
    return put('A_SalesOrder', { PurchaseOrderByCustomer: '', DeliveryBlockReason: '', HeaderBillingBlockReason: '', SenderBusinessSystemName: '', ExternalDocumentID: '', RequestedDeliveryDate: today(), SalesOrderDate: today(), ...row, SalesOrder: order, TransactionCurrency: 'EUR', TotalNetAmount: asText(sum(lines.map(one => units(one.NetAmount)))), OverallSDProcessStatus: 'A', OverallDeliveryStatus: 'A', CreationDate: today(), LastChangeDateTime: moment(), CreatedByUser: user.name })
  }

  const CHANGES: Readonly<Record<string, readonly string[]>> = { A_BusinessPartnerAddress: ['StreetName', 'HouseNumber', 'PostalCode', 'CityName', 'Region', 'Country'], A_SalesOrder: ['PurchaseOrderByCustomer', 'RequestedDeliveryDate', 'DeliveryBlockReason', 'HeaderBillingBlockReason'] }
  function patch(call: AppCall, set: string, key: string): void {
    const kept = there(set, key)
    const { row } = readBody(set, jsonOf(call.body))
    const may = CHANGES[set]
    if (may === undefined) throw new No(405, '/IWBEP/CM_MGW_RT/083', `Method 'UPDATE_ENTITY' not implemented for ${set}`)
    hasVersion(call, kept)
    const fixed = Object.keys(row).find(name => !may.includes(name))
    if (fixed !== undefined) throw business('/IWBEP/CX_SD_GEN_DPC_BUSINS', `${fixed} cannot be changed`, fixed)
    if (set === 'A_BusinessPartnerAddress') {
      const { PostalCode: code, Country: country } = { ...kept.row, ...row }
      if (!['DE', 'JP', 'KW', 'AT', 'CH'].includes(String(country))) throw business('AM/008', `Country ${String(country)} is not defined`, 'Country')
      if (country === 'DE' && !/^\d{5}$/.test(String(code))) throw business('AM/050', `Postal code ${String(code)} must have the length 5`, 'PostalCode')
      const partner = find('A_BusinessPartner', String(kept.row.BusinessPartner))
      if (partner) renew(partner, { LastChangeDate: today() })
    }
    for (const name of ['DeliveryBlockReason', 'HeaderBillingBlockReason']) if (row[name] && !['01', '02', '08'].includes(String(row[name]))) throw business('V1/000', `Block ${String(row[name])} is not defined`, name)
    renew(kept, { ...row, ...(set === 'A_SalesOrder' && { LastChangeDateTime: moment() }) })
  }
  function remove(call: AppCall, set: string, key: string): void {
    const kept = there(set, key)
    if (set !== 'A_SalesOrder' && set !== 'A_SupplierInvoice') throw new No(405, '/IWBEP/CM_MGW_RT/083', `Method 'DELETE_ENTITY' not implemented for ${set}`)
    hasVersion(call, kept)
    if (set === 'A_SupplierInvoice' && kept.row.SupplierInvoiceStatus !== 'A') throw business('M8/407', 'Only an invoice that is parked can be deleted')
    if (set === 'A_SalesOrder' && kept.row.OverallSDProcessStatus !== 'A') throw business('V1/501', `Sales order ${key} has subsequent documents and cannot be deleted`)
    rowsOf(set).delete(key)
    for (const { set: inner, by } of Object.values(tables[set]!.links ?? {})) for (const [id, { row }] of rowsOf(inner)) if (by.every(name => row[name] === kept.row[name])) rowsOf(inner).delete(id)
  }

  const POSTS: Readonly<Record<string, (body: unknown, user: User) => Row>> = { A_SupplierInvoice: postInvoice, A_MaterialDocumentHeader: postGoods, A_SalesOrder: makeSale }
  function changed(call: AppCall, service: string, path: string, user: User): Answer {
    const made = (set: string, row: Row, status = 201): Answer => {
      const { row: _, version } = there(set, keyOf(set, row))
      const open: Wanted = { fields: null, open: new Map() }
      return { status, body: { d: shownRow(set, { row, version }, open, true) } }
    }
    if (call.method === 'POST' && path === '/Cancel' && service === 'API_MATERIAL_DOCUMENT_SRV') return made('A_MaterialDocumentHeader', cancelGoods(call, user), 200)
    if (call.method === 'POST' && path === '/Cancel' && service === 'API_SUPPLIERINVOICE_PROCESS_SRV') return { status: 200, body: { d: cancelInvoice(call) } }
    if (call.method === 'POST' && path === '/Release' && service === 'API_SUPPLIERINVOICE_PROCESS_SRV') return { status: 200, body: { d: releaseInvoice(call) } }
    const { set, key } = placeIn(service, path)
    if (call.method === 'DELETE' && key !== null) { remove(call, set, key); return { status: 204 } }
    if (mediaType(call.headers) !== 'application/json') return page(415, 'Unsupported Media Type')
    if (call.method === 'POST' && key === null && Object.hasOwn(POSTS, set)) return made(set, POSTS[set]!(jsonOf(call.body), user))
    if (call.method === 'PATCH' && key !== null) { patch(call, set, key); return { status: 204 } }
    throw new No(405, '/IWBEP/CM_MGW_RT/083', `Method ${call.method} is not implemented for ${set}`)
  }

  function printedBill(call: AppCall): Answer {
    const { BillingDocument: bill } = parameters(call, { BillingDocument: 'text' }, ['BillingDocument']) as { BillingDocument: string }
    there('A_BillingDocument', bill)
    if (!printed.has(bill)) throw business('VF/001', `No output was found for billing document ${bill}`)
    return { status: 200, body: { d: { GetPDF: { __metadata: { type: 'API_BILLING_DOCUMENT_SRV.GetPDFResult' }, BillingDocument: bill, BillingDocumentBinary: Buffer.from(`%PDF-1.4\n% made-up invoice ${bill}\n%%EOF\n`).toString('base64') } } } }
  }

  function api(call: AppCall, service: string, path: string): Answer {
    const user = userOf(call)
    if (!user) return page(401, 'Logon failed', { 'www-authenticate': 'Basic realm="SAP NetWeaver Application Server [S4H/100]"' })
    if (closed.has(`*/${service}`) || closed.has(`${user.name}/${service}`)) throw new No(403, '/IWFND/MED/170', `No service found for namespace '', name '${service}', version '0001'`)
    if (call.method === 'GET' || call.method === 'HEAD') {
      const token = call.headers['x-csrf-token']?.toLowerCase() === 'fetch' ? fetched(user) : {}
      const answer = service === 'API_BILLING_DOCUMENT_SRV' && path === '/GetPDF' ? printedBill(call) : read(call, service, path, user)
      return { ...answer, headers: { ...answer.headers, ...token } }
    }
    if (!isGuarded(call, user)) return { status: 403, headers: { 'x-csrf-token': 'Required', 'content-type': 'text/plain; charset=utf-8' }, body: 'CSRF token validation failed' }
    if (user.readsOnly || own.has(service)) throw new No(403, '/IWBEP/CM_MGW_RT/160', `User ${user.name} has no authorization to change data`)
    return changed(call, service, path, user)
  }
  reset()

  const invoiceMeant = (input: Input): Kept => {
    const invoice = textIn(input, 'invoice')
    const kept = [...rowsOf('A_SupplierInvoice').values()].find(({ row }) => row.SupplierInvoice === invoice || row.SupplierInvoiceIDByInvcgParty === invoice)
    if (!kept) throw new BadCommand(`there is no invoice ${JSON.stringify(invoice.slice(0, 40))}`)
    return kept
  }
  return {
    name: 'sap',
    label: 'SAP S/4HANA: partners, orders, goods, invoices and stock',
    hosts: [HOST],
    handle(call) {
      const [service, base] = Object.entries(services).find(([, path]) => call.path === path || call.path.startsWith(`${path}/`)) ?? []
      if (service === undefined || base === undefined) return page(404, 'Not found')
      try {
        return api(call, service, decodeURIComponent(call.path.slice(base.length)))
      } catch (error) {
        if (error instanceof No) return refusal(service, error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      const [service = 'API_BUSINESS_PARTNER'] = Object.entries(services).find(([, path]) => call.path.startsWith(path)) ?? []
      if (kind === 'limit_429') return { status: 429, headers: { 'retry-after': String(retryAfter), 'content-type': 'text/plain' }, body: 'Too Many Requests' }
      if (kind === 'error_500') return refusal(service, new No(500, 'SY/530', 'An exception was raised (ordered)'))
      const user = basicOf(call.headers.authorization)?.user
      if (user !== undefined) ended.add(user.toUpperCase())
      return page(401, 'Logon failed', { 'www-authenticate': 'Basic realm="SAP NetWeaver Application Server [S4H/100]"' })
    },
    state: () => ({
      ...Object.fromEntries([['partners', 'A_BusinessPartner'], ['addresses', 'A_BusinessPartnerAddress'], ['invoices', 'A_SupplierInvoice'], ['invoice_lines', 'A_SuplrInvcItemPurOrdRef'], ['invoice_accounts', 'A_SupplierInvoiceItemGLAcct'], ['goods', 'A_MaterialDocumentItem'], ['goods_documents', 'A_MaterialDocumentHeader'], ['stock', 'A_MatlStkInAcctMod'], ['orders', 'A_PurchaseOrder'], ['order_items', 'A_PurchaseOrderItem'], ['sales', 'A_SalesOrder'], ['sales_items', 'A_SalesOrderItem']].map(([ours, set]) => [ours, all(set!)])),
      blocked_by_the_check: Object.fromEntries(blocked), released, switched_off: [...closed],
    }),
    signIns: () => ({ address: HOST, client: DEV_SAP.client, 'user and password': Object.fromEntries(USERS.map(({ name, key }) => [name, deskToken('sap', key)])) }),
    guide: {
      follows: [`${HUB}/products/SAPS4HANACloud/apis/ODATA`, ...['API_BUSINESS_PARTNER', 'API_PURCHASEORDER_PROCESS_SRV', 'CE_PURCHASEORDER_0001', 'API_MATERIAL_DOCUMENT_SRV', 'API_MATERIAL_STOCK_SRV', 'API_SUPPLIERINVOICE_PROCESS_SRV', 'API_SALES_ORDER_SRV', 'API_BILLING_DOCUMENT_SRV'].map(name => `${HUB}/api/${name}/overview`), `${NOTES}/3475617`, `${NOTES}/3365110`, `${NOTES}/3769779`, 'https://www.odata.org/documentation/odata-version-2-0/json-format/'],
      read: '2026-12-29',
      notPlayed: ['answers as Atom (XML): only JSON', '$batch, $search, and links below a record as a question of their own', 'sign-in with a certificate or OAuth', 'other goods movements than a receipt for an order and its cancellation', 'prices with conditions, taxes on sales, deliveries and new invoices to customers', 'the check for doubled invoices: it is a setting of each company, and off here', 'the exact codes of the messages of a business rule'],
      refusals: [
        { what: 'A wrong user or password, or another client than 100', answer: '401, as a page of the server', document: `${HUB}/api/API_BUSINESS_PARTNER/overview` },
        { what: 'A change without the token and the cookie of one session, or after its end (30 minutes without use)', answer: '403 "CSRF token validation failed", with x-csrf-token: Required', document: `${NOTES}/3475617` },
        { what: 'A service that nobody has switched on, or that this user may not use', answer: '403 /IWFND/MED/170', document: `${NOTES}/3365110` },
        { what: 'A field that a set does not have, a day without datetime\'…\', a number where a text belongs', answer: '400', document: 'https://www.odata.org/documentation/odata-version-2-0/uri-conventions/' },
        { what: 'In version 2 an amount without "M" or a large number without "L", a number with more places than its field, a text that is longer than its field', answer: '400', document: 'https://www.odata.org/documentation/odata-version-2-0/uri-conventions/' },
        { what: 'A condition on a field that takes none, or one value only, and a question without a condition that the set needs', answer: '400', document: 'https://sap.github.io/odata-vocabularies/docs/v2-annotations.html' },
        { what: '$apply in version 2, or for a set that does not add up', answer: '501', document: 'https://docs.oasis-open.org/odata/odata-data-aggregation-ext/v4.0/odata-data-aggregation-ext-v4.0.html' },
        { what: 'A change of a partner, an invoice or an order of a customer without If-Match', answer: '428', document: `${HUB}/api/API_SALES_ORDER_SRV/overview` },
        { what: 'The same with an old version', answer: '412', document: `${HUB}/api/API_SALES_ORDER_SRV/overview` },
        { what: 'An invoice that does not add up, in a closed period, or with more places than its currency has', answer: '400, with what is wrong in errordetails', document: `${HUB}/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview` },
        { what: 'An invoice that is there already', answer: '201: it is posted a second time', document: `${HUB}/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview` },
        { what: 'A change of the fields of an invoice (PATCH)', answer: '405', document: `${NOTES}/3769779` },
        { what: 'More goods than were ordered, or for an item that expects none', answer: '400 M7/022, M7/036', document: `${HUB}/api/API_MATERIAL_DOCUMENT_SRV/overview` },
        { what: 'To release an invoice that the check of invoices has not blocked itself', answer: '200 with "Success": false', document: `${HUB}/api/API_SUPPLIERINVOICE_PROCESS_SRV/overview` },
      ],
    },
    commands: {
      service: {
        takes: '{ "name": "API_PURCHASEORDER_2", "on": false, "user"?: "MIA" }: an administrator switches a service off or on, for everybody or for one user',
        run(input) {
          onlyFields(input, 'name', 'on', 'user')
          const [name, user] = [textIn(input, 'name'), maybeText(input, 'user') ?? '*']
          if (!Object.hasOwn(services, name)) throw new BadCommand(`name is one of ${Object.keys(services).join(', ')}`)
          if (user !== '*' && !USERS.some(one => one.name === user)) throw new BadCommand(`user is one of ${USERS.map(one => one.name).join(', ')}`)
          if (typeof input.on !== 'boolean') throw new BadCommand('on is true or false')
          if (input.on) closed.delete(`${user}/${name}`)
          else closed.add(`${user}/${name}`)
        },
      },
      see: {
        takes: '{ "user": "MIA", "set": "Kunden", "field": "Region", "values": ["Nord"] }: of this set the user sees only the records with these values',
        run(input) {
          onlyFields(input, 'user', 'set', 'field', 'values')
          const [user, set, field] = [textIn(input, 'user'), textIn(input, 'set'), textIn(input, 'field')]
          if (!USERS.some(({ name }) => name === user) || tables[set]?.fields[field] === undefined || !Array.isArray(input.values)) throw new BadCommand('user, set and field are ones that are there, and values is a list')
          sights.push({ user, set, field, values: input.values.map(String) })
        },
      },
      change: {
        takes: '{ "set": "Kunden", "add"?: [{ … }], "remove"?: [["4711"]] }: somebody adds records to a service that the company has made, or deletes some by their keys',
        run(input) {
          onlyFields(input, 'set', 'add', 'remove')
          const set = textIn(input, 'set')
          if (!own.has(tables[set]?.service ?? '')) throw new BadCommand('set is one of a service that the company has made')
          for (const row of rowsFrom(tables[set]!, input.add ?? [])) put(set, row)
          for (const key of Array.isArray(input.remove) ? input.remove : []) rowsOf(set).delete((key as unknown[]).map(String).join('/'))
        },
      },
      end_sessions: { takes: '{}: every session ends, and every token with it', run(input) { onlyFields(input); sessions.clear() } },
      order: {
        takes: '{ "supplier": "17300001", "material"?: "TG11", "quantity"?: "10", "price"?: "12.50", "change"?: "4500000001" }: a buyer orders something, or saves an order again',
        run(input) {
          onlyFields(input, 'supplier', 'material', 'quantity', 'price', 'change')
          const change = maybeText(input, 'change')
          if (change !== undefined) {
            const kept = find('A_PurchaseOrder', change)
            if (!kept) throw new BadCommand(`there is no order ${JSON.stringify(change.slice(0, 40))}`)
            renew(kept, { LastChangeDateTime: moment() })
            return { order: change }
          }
          const [order, material] = [String(++counts.order), maybeText(input, 'material') ?? 'TG11']
          const [first] = START.A_PurchaseOrderItem!
          if (!Object.hasOwn(MATERIALS, material)) throw new BadCommand(`material is one of ${Object.keys(MATERIALS).join(', ')}`)
          put('A_PurchaseOrder', { ...START.A_PurchaseOrder![0]!, PurchaseOrder: order, Supplier: textIn(input, 'supplier'), PurchaseOrderDate: today(), CreationDate: today(), LastChangeDateTime: moment() })
          put('A_PurchaseOrderItem', { ...first!, PurchaseOrder: order, Material: material, PurchaseOrderItemText: MATERIALS[material]!.text, OrderQuantity: maybeText(input, 'quantity') ?? '10', NetPriceAmount: maybeText(input, 'price') ?? '12.50' })
          return { order }
        },
      },
      receive: {
        takes: '{ "order": "4500000001", "item": "10", "quantity": "8", "note": "LS-1" }: a colleague in the warehouse posts that goods have arrived',
        run(input) {
          onlyFields(input, 'order', 'item', 'quantity', 'note')
          const [order, item] = [textIn(input, 'order'), textIn(input, 'item')]
          const day = `${today()}T00:00:00`
          try {
            const unit = itemOf(order, item).row.PurchaseOrderQuantityUnit
            const line = { GoodsMovementType: '101', GoodsMovementRefDocType: 'B', PurchaseOrder: order, PurchaseOrderItem: item, QuantityInEntryUnit: textIn(input, 'quantity'), EntryUnit: unit }
            return { document: postGoods({ GoodsMovementCode: '01', PostingDate: day, DocumentDate: day, ReferenceDocument: textIn(input, 'note'), to_MaterialDocumentItem: [line] }, USERS[1]!).MaterialDocument }
          } catch (error) {
            throw new BadCommand((error as Error).message)
          }
        },
      },
      sale: {
        takes: '{ "customer": "17100001", "change"?: "2", "delivered"?: true }: a colleague enters an order of a customer, or changes one, or it is delivered',
        run(input) {
          onlyFields(input, 'customer', 'change', 'delivered')
          const change = maybeText(input, 'change')
          if (change === undefined) return { order: makeSale({ SalesOrderType: 'OR', SalesOrganization: '1010', DistributionChannel: '10', OrganizationDivision: '00', SoldToParty: textIn(input, 'customer'), to_Item: [{ Material: 'TG11', RequestedQuantity: '1', RequestedQuantityUnit: 'PC' }] }, USERS[1]!).SalesOrder }
          const kept = find('A_SalesOrder', change)
          if (!kept) throw new BadCommand(`there is no order ${JSON.stringify(change.slice(0, 40))}`)
          renew(kept, { LastChangeDateTime: moment(), ...(input.delivered === true && { OverallSDProcessStatus: 'C', OverallDeliveryStatus: 'C' }) })
          return { order: change }
        },
      },
      invoice: {
        takes: '{ "invoice": "RE-2027-0042", "block"?: "A", "blocked_by_the_check"?: true, "text"?: "…" }: a colleague changes an invoice in SAP',
        run(input) {
          onlyFields(input, 'invoice', 'block', 'blocked_by_the_check', 'text')
          const kept = invoiceMeant(input)
          const [block, text] = [maybeText(input, 'block'), maybeText(input, 'text')]
          renew(kept, { ...(block !== undefined && { PaymentBlockingReason: block }), ...(text !== undefined && { DocumentHeaderText: text }) })
          if (input.blocked_by_the_check === true) blocked.set(keyOf('A_SupplierInvoice', kept.row), 'by hand of a test')
        },
      },
      print: { takes: '{ "invoice": "90000002" }: an invoice to a customer is printed, so there is a file of it', run(input) { onlyFields(input, 'invoice'); printed.add(textIn(input, 'invoice')) } },
      revoke: {
        takes: '{ "user": "NEXGILE_AGENTS" }: an administrator locks this user',
        run(input) {
          onlyFields(input, 'user')
          const user = textIn(input, 'user').toUpperCase()
          if (!USERS.some(({ name }) => name === user)) throw new BadCommand(`user is one of ${USERS.map(({ name }) => name).join(', ')}`)
          ended.add(user)
        },
      },
    },
    begin(all) {
      if (!isRecord(all)) throw new BadCommand('sap begins with an object')
      const { services: made, ...start } = all
      if (made !== undefined) {
        own = readServices(made)
        services = { ...SERVICES_OF_SAP, ...Object.fromEntries([...own].map(([name, { path }]) => [name, path])) }
        tables = { ...TABLES_OF_SAP, ...Object.fromEntries([...own.values()].flatMap(one => Object.entries(one.tables))) }
        for (const { rows } of own.values()) for (const [set, some] of Object.entries(rows)) for (const row of some) put(set, row)
      }
      if (Object.keys(start).some(set => !Object.hasOwn(TABLES_OF_SAP, set) || keptIn(set) !== set) || Object.values(start).some(rows => !Array.isArray(rows))) throw new BadCommand(`sap begins with rows by their set: { "A_PurchaseOrder": [{ "PurchaseOrder": "4500000001", … }], … }, and with "services" of the company itself (sap/own-services.ts). The sets are ${Object.keys(TABLES_OF_SAP).filter(set => keptIn(set) === set).join(', ')}`)
      for (const [set, rows] of Object.entries(start)) {
        const known = (rows as unknown[]).map(row => { try { return readRow(set, row) } catch (error) { throw new BadCommand(`${set}: ${(error as Error).message}`) } })
        rowsOf(set).clear()
        for (const row of known) put(set, row)
      }
    },
    reset,
  }
}
/** A row of a test, as the state shows it. */
function readRow(set: string, value: unknown): Row {
  const table = TABLES_OF_SAP[set]!
  if (!isRecord(value)) throw new Error('each row is an object')
  const wrong = Object.keys(value).find(name => !Object.hasOwn(table.fields, name))
  if (wrong !== undefined) throw new Error(`there is no field ${JSON.stringify(wrong.slice(0, 60))}`)
  const missing = table.keys.find(name => typeof value[name] !== 'string')
  if (missing !== undefined) throw new Error(`${missing} is a text and has to be there`)
  return value as Row
}
