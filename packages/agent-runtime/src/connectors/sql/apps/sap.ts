/**
 * SAP, asked over its OData services, version 2 and 4, and only with GET. Read on 1 January 2027:
 * https://help.sap.com/doc/saphelp_nw75/7.5.5/en-US/97/422751c639276ee10000000a445394/content.htm (what SAP Gateway takes),
 * https://userapps.support.sap.com/sap/support/knowledge/en/3616518 (pages in place of `$inlinecount`).
 *
 * - The connection names the services. Each of them is a place of its own with its sets, and its `$metadata` says what they are like.
 * - ABAP has no "without a value": a text is '' then, a number 0, and a day the one of the year 0, which stands before every other one.
 * - No address of an answer is followed. The next page is what stands behind the last key of the page before, so a list that grows while it is read has each record once.
 * - Version 4 adds up where a service says that it can. Version 2 never does: what one of its sets for reports gives for some of the fields is no record.
 */
import type { AccountReport, Around } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { Said } from '../warehouse/caller.ts'
import { SaidNo } from '../warehouse/session.ts'
import { ALWAYS, type App, type AppField, type AppObject, type AppTable, type Cell, type Comparison, hasForm, NEVER, strangeCell, type Sums, type Test, toldOf, type Wanted, wordedBy } from './app.ts'
import { Client, type ClientOptions, queryOf } from './client.ts'
import { MOST_FIELDS, type ODataField, type ODataService, type ODataSet, readMetadata, TooManyFields } from './odata-metadata.ts'

export const TITLE = 'SAP'
const PAGE = 2_000
/** A server of SAP takes an address of 8 KB, when nobody has changed its settings. */
const MOST_LETTERS = 7_500
const MOST_LETTERS_OF_WHERE = 5_500
/** What a service is like is asked for again after this time. */
const KNOWN_MS = 10 * 60_000

const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)

export interface SapOptions extends Pick<ClientOptions, 'base' | 'signIn'> {
  around: Pick<Around, 'fetch' | 'now' | 'kept'>
  /** `/sap/opu/odata/sap/API_SALES_ORDER_SRV`, `/sap/opu/odata4/sap/…/0001`. */
  services: readonly string[]
  /** Three digits, such as `100`. Without it, the server takes its own. */
  client?: string | undefined
  /** In which language the names of the fields are. */
  language?: string | undefined
}
interface Service extends ODataService { name: string; path: string }
interface SapField extends AppField { odata: ODataField }
interface SapTable extends AppTable { service: Service; set: ODataSet; fields: readonly SapField[] }

/** `API_SALES_ORDER_SRV` out of the address of a service of version 2, `purchaseorder` out of one of version 4. */
export function serviceName(path: string): string {
  const parts = path.split('/').filter((part) => part !== '').map((part) => part.replace(/;.*$/, ''))
  return /^\d{4}$/.test(parts.at(-1)!) && parts.length > 1 ? parts.at(-2)! : parts.at(-1)!
}
const SERVICE = /^(?:\/[\w.~-]+(?:;[\w=.,-]+)?){2,10}$/
export const isService = (path: string): boolean => path.length <= 300 && SERVICE.test(path) && !path.split('/').some((part) => part === '.' || part === '..')

export class Sap implements App {
  readonly title = TITLE
  readonly ignoresCase = false
  readonly empties = 'lowest'
  readonly keysAtOnce = 80
  readonly client: Client
  readonly schema: string | null
  private readonly names: ReadonlyMap<string, string>

  constructor(private readonly options: SapOptions) {
    const { base, around, signIn, services, client, language = 'en' } = options
    if (!services.every(isService)) throw refused('bad_settings', 'The address of a service begins with "/", such as /sap/opu/odata/sap/API_SALES_ORDER_SRV.')
    this.names = new Map(services.map((path) => [serviceName(path), path]))
    this.schema = this.names.size === 1 ? [...this.names.keys()][0]! : null
    this.client = new Client({
      title: TITLE, base, around, failure: failureOf,
      signIn: async (refused) => ({ ...(client !== undefined && { 'sap-client': client }), 'accept-language': language, ...(await signIn(refused)) }),
      // a description is XML, and a number of records stands there alone
      read: (text, read) => (/^\uFEFF?\s*</.test(text) ? text : read(text.replace(/^\uFEFF/, ''))),
    })
  }

  // --- what there is ---

  private service(name: string, signal: AbortSignal): Promise<Service> {
    const { around: { kept, now } } = this.options
    const key = `sap ${name}`
    const known = kept.get(key) as { at: number; service: Promise<Service> } | undefined
    if (known && now().getTime() - known.at < KNOWN_MS) return known.service
    const path = this.names.get(name)!
    const service = this.client.get(`${path}/$metadata`, signal, { accept: 'application/xml' }).then(({ body }): Service => {
      try {
        return { ...readMetadata(String(body)), name, path }
      } catch (error) {
        if (error instanceof TooManyFields) throw refused('bad_answer', `The service "${name}" of SAP has more than ${MOST_FIELDS.toLocaleString('en-US')} fields. Name a smaller one.`)
        throw isPage(body) ? signInPage() : refused('bad_answer', `SAP does not say in a form that it describes what the service "${name}" is like.`)
      }
    })
    kept.set(key, { at: now().getTime(), service })
    service.catch(() => kept.delete(key))
    return service
  }

  /** Those that the account may use. The check of the connection names the others. */
  private async services(signal: AbortSignal): Promise<Service[]> {
    const all: Service[] = []
    let missing: unknown
    for (const name of this.names.keys()) {
      try {
        all.push(await this.service(name, signal))
      } catch (error) {
        if (!isClosed(error)) throw error
        missing = error
      }
    }
    if (all.length === 0) throw missing
    return all
  }

  async objects(signal: AbortSignal): Promise<AppObject[]> {
    return (await this.services(signal)).flatMap(({ name: schema, sets }) => sets.map(({ name, label }) => ({ schema, name, about: label === name ? null : label })))
  }

  async object({ schema, name }: { schema: string | null; name: string }, signal: AbortSignal): Promise<SapTable | null> {
    const own = schema === null ? null : [...this.names.keys()].find((one) => one.toLowerCase() === schema.toLowerCase())
    if (own === undefined) return null
    const found = (own === null ? await this.services(signal) : [await this.service(own, signal)]).flatMap((service) => {
      const set = service.sets.find((one) => one.name === name) ?? service.sets.find((one) => one.name.toLowerCase() === name.toLowerCase())
      return set ? [{ service, set }] : []
    })
    if (found.length > 1) throw refused('no_table', `Several services of SAP have "${name}". Write the service in front of it: ${found.map(({ service }) => `"${service.name}"."${found[0]!.set.name}"`).join(' or ')}.`)
    return found[0] ? tableOf(found[0].service, found[0].set) : null
  }

  async account(signal: AbortSignal): Promise<AccountReport> {
    const refusals: string[] = []
    let version = TITLE
    for (const name of this.names.keys()) {
      try {
        const { isNew, sets } = await this.service(name, signal)
        version = `SAP (OData ${isNew ? '4' : '2'})`
        if (sets.length === 0) refusals.push(`The service "${name}" has no list of records.`)
      } catch (error) {
        if (!isClosed(error)) throw error
        refusals.push(`SAP does not give the service "${name}" to this account.`)
      }
    }
    return { version, refusal: refusals[0] ?? null, canChange: null, warnings: ['SAP does not tell over OData what an account may change. Nothing of this connection can send a change. Give the account only roles that display.'] }
  }

  // --- OData ---

  worded(table: AppTable, test: Test) {
    const { service } = table as SapTable
    const said = wordedBy(test, { leaf: (one) => leaf(one, service.isNew), all: (parts) => `(${parts.join(' and ')})`, any: (parts) => `(${parts.join(' or ')})`, mayAny: (tests) => tests.every(hasFreeFields) })
    return said !== null && encodeURIComponent(said.text).length > MOST_LETTERS_OF_WHERE ? null : said
  }

  canSum(table: AppTable, { by, of }: Sums): boolean {
    const { set } = table as SapTable
    // how many there are, each service says
    if (by.length === 0 && of.every(({ how }) => how === 'records')) return set.canCount
    return set.canSum && !by.some(({ not }) => not?.has('group')) && of.every((one) => {
      if (one.how === 'records') return true
      const { isFilled, odata: { sums, unit } } = one.field as SapField
      if (one.how === 'filled') return isFilled === true
      // euros and dollars are never one sum, and nobody knows what SAP says to that
      if (one.field.not?.has('sum') || (unit !== null && !by.some(({ name }) => name === unit))) return false
      return (sums === null || sums.includes({ sum: 'sum', least: 'min', most: 'max' }[one.how])) && (one.how !== 'least' || isFilled === true)
    })
  }

  callsFor(table: AppTable, rows: number): number {
    return Math.floor(rows / this.pageOf(table as SapTable)) + 1
  }

  /** Some services give fewer rows at once than they are asked for. Once is enough to know it. */
  private pageOf({ schema, name }: SapTable): number {
    return (this.options.around.kept.get(`sap page ${schema}.${name}`) as number | undefined) ?? PAGE
  }

  async count({ table, where }: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number | null> {
    const { service: { path }, set } = table as SapTable
    this.hasConditions(table as SapTable, where)
    if (!set.canCount) return null
    const { body } = await this.client.get(this.address(`${path}/${set.name}/$count`, { $filter: where ?? undefined }), signal, { accept: 'text/plain' })
    if (!/^\d{1,15}$/.test(String(body).trim())) throw isPage(body) ? signInPage() : refused('bad_answer', `SAP does not say how many records "${set.name}" has.`)
    return Number(String(body).trim())
  }

  async *pages({ table, fields, where, top }: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]> {
    const { service: { path, isNew }, set, key, fields: all } = table as SapTable
    this.hasConditions(table as SapTable, where)
    const keys = key.flatMap((name) => all.find((field) => field.name === name) ?? [])
    const isSorted = keys.length === key.length && keys.length > 0 && keys.every(({ not }) => !not?.has('sort'))
    // behind the last key, where such a comparison is one that SAP takes
    const isSeeking = (top === null || top.order.length === 0) && isSorted && set.canPage && keys.every(({ not, type, odata }) => !not?.has('filter') && odata.only === null && (type === 'text' ? odata.type === 'Edm.String' : type === 'whole' || type === 'day'))
    const order = [...(top?.order ?? []).map(({ field, down }) => `${field.name}${down ? ' desc' : ''}`), ...(isSorted ? keys.filter((one) => !top?.order.some(({ field }) => field === one)).map(({ name }) => name) : [])].join(',')
    // with its key a record is known again on the next page
    const wanted = (isSorted && (top === null || top.rows > PAGE) ? [...new Set([...fields, ...keys])] : fields) as SapField[]
    const places = fields.map((field) => wanted.indexOf(field as SapField))
    let [given, behind, first] = [0, null as string | null, null as string | null]
    for (;;) {
      const asked = Math.min(PAGE, (top?.rows ?? Number.POSITIVE_INFINITY) - given)
      if (asked <= 0) return
      const filter = behind === null ? where : where === null ? behind : `${where} and ${behind}`
      const { body } = await this.client.get(this.address(`${path}/${set.name}`, { $filter: filter ?? undefined, $select: wanted.map(({ name }) => name).join(','), $orderby: order || undefined, ...(set.canPage && { $top: asked, $skip: !isSeeking && given > 0 ? given : undefined }) }), signal, { accept: accepted(isNew), ...(isNew && { prefer: `odata.maxpagesize=${PAGE}` }) })
      const { rows, hasMore } = answerOf(body, isNew, set.name)
      const cells = rows.map((row) => wanted.map((field) => cellOf(field, toldOf(row, field.name), isNew)))
      if (isSorted && cells.length > 0) {
        const key = JSON.stringify(keys.map((field) => cells[0]![wanted.indexOf(field)] ?? null))
        // the same page again and again would never end
        if (given > 0 && key === first) throw refused('bad_answer', `SAP gives the same records of "${set.name}" again and again.`)
        first = key
      }
      yield cells.map((row) => places.map((place) => row[place]!))
      given += rows.length
      if (hasMore && rows.length > 0 && rows.length < asked) this.options.around.kept.set(`sap page ${table.schema}.${table.name}`, rows.length)
      if (rows.length === 0 || (!hasMore && rows.length < asked)) return
      if (!set.canPage) { if (hasMore) throw refused('needs_calls', `SAP gives only a part of "${set.name}", and has no way to ask for the rest. Say more in WHERE.`); return }
      if (isSeeking) {
        const last = cells.at(-1)!
        behind = behindKey(keys, keys.map((field) => last[wanted.indexOf(field)]!), isNew)
      }
    }
  }

  async sums({ table, where }: Pick<Wanted, 'table' | 'where'>, { by, of }: Sums, signal: AbortSignal): Promise<Cell[][] | null> {
    const { service: { path }, set } = table as SapTable
    if (by.length === 0 && of.every(({ how }) => how === 'records')) { const count = String(await this.count({ table, where }, signal)); return [of.map(() => count)] }
    this.hasConditions(table as SapTable, where)
    const parts = of.map((one, at) => (one.how === 'records' || one.how === 'filled' ? `$count as nx${at}` : `${one.field.name} with ${{ sum: 'sum', least: 'min', most: 'max' }[one.how]} as nx${at}`))
    const names = by.map(({ name }) => name)
    const added = parts.length > 0 ? `aggregate(${parts.join(',')})` : null
    const apply = [...(where === null ? [] : [`filter(${where})`]), names.length > 0 ? `groupby((${names.join(',')})${added === null ? '' : `,${added}`})` : added!].join('/')
    const { body } = await this.client.get(this.address(`${path}/${set.name}`, { $apply: apply }), signal, { accept: accepted(true), prefer: `odata.maxpagesize=${PAGE}` })
    const { rows, hasMore } = answerOf(body, true, set.name)
    if (hasMore) return null
    if (rows.some((row) => !of.every((_, at) => Object.hasOwn(row, `nx${at}`)))) throw refused('bad_answer', `SAP gave groups of "${set.name}" without the sums that it was asked for.`)
    return rows.map((row) => [...by.map((field) => cellOf(field as SapField, toldOf(row, field.name), true)), ...of.map((one, at) => ('field' in one && one.how !== 'filled' ? cellOf(one.field as SapField, toldOf(row, `nx${at}`), true) : String(toldOf(row, `nx${at}`))))])
  }

  private address(path: string, query: Record<string, string | number | undefined>): string {
    const address = `${path}?${queryOf(query)}`.replace(/\?$/, '')
    if (address.length > MOST_LETTERS) throw refused('too_long', 'This question names too many fields or values for one call to SAP. Ask for fewer fields.')
    return address
  }

  /** Some sets answer nothing but a mistake as long as nobody says for which company or year. */
  private hasConditions({ set: { name, needs, needsFilter } }: SapTable, where: string | null): void {
    const named = new Set((where ?? '').replaceAll(/'(?:[^']|'')*'/g, '').match(/[\p{L}_][\p{L}\p{N}_]*/gu))
    const missing = needs.filter((field) => !named.has(field))
    if (missing.length > 0 || (needsFilter && where === null)) throw refused('needs_condition', `SAP answers for "${name}" only when the question says which ones are meant. ${missing.length > 0 ? `Add a condition with ${missing.map((field) => `"${field}"`).join(' and ')} to WHERE.` : 'Add a condition to WHERE.'}`)
  }
}

const isClosed = (error: unknown): boolean => error instanceof SaidNo && (error.code === 'no_table' || error.code === 'no_access')
const accepted = (isNew: boolean): string => (isNew ? 'application/json;odata.metadata=minimal;IEEE754Compatible=true' : 'application/json')

// --- what a set is like ---

const TYPES: Readonly<Record<string, AppField['type']>> = {
  'Edm.String': 'text', 'Edm.Guid': 'text', 'Edm.Byte': 'whole', 'Edm.SByte': 'whole', 'Edm.Int16': 'whole', 'Edm.Int32': 'whole', 'Edm.Int64': 'whole', 'Edm.Decimal': 'decimal', 'Edm.Double': 'double', 'Edm.Single': 'double', 'Edm.Float': 'double',
  'Edm.Boolean': 'yes_no', 'Edm.DateTime': 'local', 'Edm.DateTimeOffset': 'moment', 'Edm.Date': 'day', 'Edm.Time': 'clock', 'Edm.TimeOfDay': 'clock',
}
const NUMBERS: ReadonlySet<AppField['type']> = new Set(['whole', 'decimal', 'double'])

function tableOf(service: Service, set: ODataSet): SapTable {
  const named = new Set(set.fields.map(({ name }) => name))
  const links = Map.groupBy(set.links, ({ field }) => field)
  const fields = set.fields.flatMap((odata): SapField[] => {
    const { name, type: edm, canBeNull, length, precision, scale, label, hint, format, unit, words, not } = odata
    const type = edm === 'Edm.DateTime' && format === 'Date' ? 'day' : TYPES[edm]
    // a file, or a part with fields of its own
    if (type === undefined) return []
    const [all, behind] = [precision ?? 38, scale ?? (precision === null ? 9 : 0)]
    const said = `${edm.slice(4)}${type === 'decimal' ? `(${all}, ${behind})` : length !== null ? `(${length})` : ''}`
    const about = [label !== null && label !== name ? `${label}.` : '', hint !== null && hint !== label ? `${hint}.` : '', unit !== null && named.has(unit) ? `Its unit or currency is in ${unit}.` : '', words !== null && named.has(words) ? `In words it is in ${words}.` : '', type === 'local' ? 'SAP says no zone with this time.' : ''].filter((part) => part !== '').join(' ')
    const to = (links.get(name) ?? []).map((link) => ({ table: link.set, field: link.to }))
    return [{
      name, type, said, about: about === '' ? null : about.slice(0, 1_000), odata,
      ...(type === 'decimal' && { digits: [all, behind] as const }),
      ...((!canBeNull && type !== 'text' && type !== 'day' && type !== 'moment' && type !== 'local') || (!service.isNew && (NUMBERS.has(type) || type === 'yes_no')) ? { isFilled: true as const } : {}),
      ...(to.length > 0 && { to }),
      ...(not.size > 0 && { not }),
    }]
  })
  return { schema: service.name, name: set.name, about: set.label === null || set.label === set.name ? null : `${set.label}.`, fields, key: set.key, service, set }
}

// --- values ---

const signInPage = (): SqlFailure => new SaidNo('refused', 'no_login', 'SAP answers with a page for people who sign in. Its services need a user and a password, or a token, without such a page.', 'page')
const isPage = (body: unknown): boolean => typeof body === 'string' && /<html/i.test(body.slice(0, 1_000))

function answerOf(body: unknown, isNew: boolean, set: string): { rows: Array<Record<string, unknown>>; hasMore: boolean } {
  const { d, value, ...rest } = (body ?? {}) as { d?: unknown; value?: unknown }
  // some services of version 2 give the list without "results"
  const inside = (isNew ? value : Array.isArray(d) ? d : (d as { results?: unknown } | undefined)?.results)
  if (!Array.isArray(inside) || !inside.every((row) => typeof row === 'object' && row !== null)) throw isPage(body) ? signInPage() : refused('bad_answer', `SAP gave the records of "${set}" in a form that it does not describe.`)
  return { rows: inside as Array<Record<string, unknown>>, hasMore: isNew ? '@odata.nextLink' in rest || '@nextLink' in rest : typeof (d as { __next?: unknown })?.__next === 'string' }
}

/** "0000-00-00": ABAP has a day for "none". */
const isNoDay = (text: string): boolean => text === '' || /^0000/.test(text)
function cellOf({ name, type }: SapField, value: unknown, isNew: boolean): Cell {
  if (value === null || value === undefined) return null
  if (typeof value === 'object') throw refused('bad_answer', `SAP gave something in "${name}" that is no single value.`)
  const text = String(value)
  const strange = (): SqlFailure => refused('bad_answer', `SAP gave something in "${name}" that is no ${type === 'clock' ? 'time' : 'day'}.`)
  switch (type) {
    // ABAP has no text without a value
    case 'text': return text === '' ? null : text
    case 'day': case 'local': case 'moment': {
      if (isNoDay(text)) return null
      if (isNew) return text
      const ms = /^\/Date\((-?\d{1,15})(?:[+-]\d{1,4})?\)\/$/.exec(text)?.[1]
      if (ms === undefined) throw strange()
      const shown = new Date(Number(ms)).toISOString()
      return type === 'day' ? shown.slice(0, 10) : type === 'local' ? shown.slice(0, -1) : shown
    }
    case 'clock': {
      if (isNew) return text
      const [, hours = '0', minutes = '0', seconds = '0'] = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(text) ?? (() => { throw strange() })()
      return `${hours.padStart(2, '0')}:${minutes.padStart(2, '0')}:${seconds.padStart(2, '0')}`
    }
    default: return text
  }
}

// --- conditions ---

type Leaf = Exclude<Test, { all: unknown } | { any: unknown }>
const SIGNS: Readonly<Record<Comparison, string>> = { '=': 'eq', '<>': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' }
const WHOLES: Readonly<Record<string, readonly [least: bigint, most: bigint]>> = { 'Edm.Byte': [0n, 255n], 'Edm.SByte': [-128n, 127n], 'Edm.Int16': [-32_768n, 32_767n], 'Edm.Int32': [-2_147_483_648n, 2_147_483_647n], 'Edm.Int64': [-(2n ** 63n), 2n ** 63n - 1n] }
const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`
/** The first day that is one. */
const firstDay = (isNew: boolean): string => (isNew ? '0001-01-01' : '1753-01-01')

/** A field that takes one value only takes no "or" either. */
const hasFreeFields = (test: Test): boolean => ('all' in test ? test.all.every(hasFreeFields) : 'any' in test ? test.any.every(hasFreeFields) : (test.field as SapField).odata.only === null)

/** The value as the service takes it in an address, or null when it takes none like it. */
function literal({ type, digits, odata: { type: edm } }: SapField, value: string, isNew: boolean): string | null {
  switch (type) {
    case 'text': return edm !== 'Edm.Guid' ? inText(value) : isNew ? value : `guid'${value}'`
    case 'whole': {
      const [least, most] = WHOLES[edm]!
      return BigInt(value) < least || BigInt(value) > most ? null : edm === 'Edm.Int64' && !isNew ? `${value}L` : value
    }
    case 'decimal': return value.replace(/^-|\..*$/g, '').replace(/^0+/, '').length > digits![0] - digits![1] ? null : isNew ? value : `${value}M`
    case 'yes_no': return value
    case 'day': return value < firstDay(isNew) ? null : isNew ? value : `datetime'${value}T00:00:00'`
    case 'local': return value < firstDay(isNew) ? null : `datetime'${value}'`
    case 'moment': return value < firstDay(isNew) ? null : isNew ? value : `datetimeoffset'${value}'`
    case 'double': case 'clock': return null
  }
}

/** A time between two that the field can have. Null: it can have this one. */
function roundTime({ field, is, value }: Leaf & { is: Comparison; value: string }): Leaf | 'never' {
  const { precision } = (field as SapField).odata
  const [, before, behind = '', zone] = /^([^.]+)(?:\.(\d+?)0*)?(Z?)$/.exec(value)!
  const most = precision ?? 0
  const written = (fraction: string): string => `${before}${/[1-9]/.test(fraction) ? `.${fraction}` : ''}${zone}`
  if (behind.length <= most) return { field, is, value: written(behind) }
  if (is === '=') return 'never'
  return is === '<>' ? { field, is: 'not_empty' } : { field, is: is.startsWith('<') ? '<=' : '>', value: written(behind.slice(0, most)) }
}

function leaf(test: Leaf, isNew: boolean): { text: string; isExact: boolean } | null {
  const field = test.field as SapField
  const { name, type, odata, isFilled } = field
  if (field.not?.has('filter') || type === 'clock' || type === 'double') return null
  const exact = (text: string) => ({ text, isExact: true })
  const isTime = type === 'day' || type === 'local' || type === 'moment'
  /** With a value: ABAP has one for "none", and it stands before the others. */
  const isSome = type === 'text' ? [`${name} ne ''`, ...(isNew && odata.canBeNull ? [`${name} ne null`] : [])] : isTime ? [`${name} ge ${literal(field, type === 'day' ? firstDay(isNew) : `${firstDay(isNew)}T00:00:00${type === 'moment' ? 'Z' : ''}`, isNew)!}`] : odata.canBeNull && isNew ? [`${name} ne null`] : []
  const joined = (parts: readonly string[], word: string): string => (parts.length === 1 ? parts[0]! : `(${parts.join(` ${word} `)})`)
  if (test.is === 'empty' || test.is === 'not_empty') {
    if (isFilled) return exact(test.is === 'empty' ? NEVER : ALWAYS)
    if (odata.only !== null) return null
    if (test.is === 'not_empty') return exact(joined(isSome, 'and'))
    // how SAP sees "without a day" in a condition, no document says
    return type === 'text' && odata.type === 'Edm.String' ? exact(joined([`${name} eq ''`, ...(isNew && odata.canBeNull ? [`${name} eq null`] : [])], 'or')) : null
  }
  if (type === 'text') return inWords(test, field, isNew, isSome)
  if (odata.only !== null && test.is !== '=' && !(odata.only === 'some' && test.is === 'in')) return null
  if (test.is === 'in') {
    const values = test.values.map((value) => literal(field, value, isNew))
    return values.every((value) => value !== null) ? exact(joined([...new Set(values)].map((value) => `${name} eq ${value}`), 'or')) : null
  }
  if (!('value' in test) || test.is === 'begins' || test.is === 'has' || test.is === 'ends') return null
  const rounded = type === 'moment' || type === 'local' ? roundTime(test as Leaf & { is: Comparison; value: string }) : test
  if (rounded === 'never') return exact(NEVER)
  if (!('value' in rounded)) return leaf(rounded, isNew)
  const value = literal(field, rounded.value, isNew)
  if (value === null) return null
  const text = `${name} ${SIGNS[rounded.is as Comparison]} ${value}`
  // the day for "none" stands before every other one, and is another one than each of them
  return exact(isFilled || rounded.is === '=' || rounded.is.startsWith('>') || (!isTime && !rounded.is.includes('<>')) ? text : joined([text, ...isSome], 'and'))
}

const GUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
/** How a text is found, as SAP stores it: in capitals, with zeros in front, and without spaces at its end. So more than the same ones can be found. */
function inWords(test: Leaf, field: SapField, isNew: boolean, isSome: readonly string[]): { text: string; isExact: boolean } | null {
  const { name, odata: { type, length, format, only } } = field
  const fits = (value: string): boolean => (type === 'Edm.Guid' ? GUID.test(value) : length === null || value.length <= length)
  const isSame = (value: string): boolean => type === 'Edm.Guid' || (!value.endsWith(' ') && (format !== 'UpperCase' || value === value.toUpperCase()) && !(/^0\d*$/.test(value) && value !== '0') && !/[\u0000-\u001f]/.test(value))
  const one = (value: string): string => `${name} eq ${literal(field, value, isNew)!}`
  switch (test.is) {
    case '=': case 'in': {
      const values = [...new Set(test.is === '=' ? [test.value] : (test as { values: readonly string[] }).values)].filter((value) => value !== '' && fits(value))
      if (values.length === 0) return { text: NEVER, isExact: true }
      if (only === 'one' && values.length > 1) return null
      return { text: values.length === 1 ? one(values[0]!) : `(${values.map(one).join(' or ')})`, isExact: values.every(isSame) }
    }
    case '<>': {
      if (only !== null) return null
      // what finds more than this text would leave out more than it
      const { value } = test
      if (!isSame(value)) return { text: isSome.length === 1 ? isSome[0]! : `(${isSome.join(' and ')})`, isExact: false }
      return { text: value === '' || !fits(value) ? (isSome.length === 1 ? isSome[0]! : `(${isSome.join(' and ')})`) : `(${name} ne ${literal(field, value, isNew)!} and ${isSome.join(' and ')})`, isExact: true }
    }
    case 'begins': case 'has': case 'ends': {
      const { value } = test
      // signs that stand for others in a pattern of ABAP
      if (only !== null || type === 'Edm.Guid' || /[*+#%_\u0000-\u001f]/.test(value) || value !== value.trim() || (length !== null && value.length > length)) return null
      // some services look for the small letters too
      return { text: test.is === 'has' ? (isNew ? `contains(${name},${inText(value)})` : `substringof(${inText(value)},${name})`) : `${test.is === 'begins' ? 'startswith' : 'endswith'}(${name},${inText(value)})`, isExact: false }
    }
    default: return null
  }
}

/** Every record whose key comes after this one. */
function behindKey(keys: readonly SapField[], values: readonly Cell[], isNew: boolean): string {
  const [first, ...rest] = keys as [SapField, ...SapField[]]
  if (first.type !== 'text' && !hasForm(first, values[0] ?? '')) throw strangeCell(TITLE, first)
  const value = first.type === 'text' ? inText(values[0] ?? '') : literal(first, values[0] ?? '', isNew)!
  const later = `${first.name} gt ${value}`
  return rest.length === 0 ? later : `(${later} or (${first.name} eq ${value} and ${behindKey(rest, values.slice(1), isNew)}))`
}

// --- what goes wrong ---

/** The words of SAP can hold a value of the question, so only its number for what went wrong is told. */
function failureOf({ status, body }: Said): SqlFailure | null {
  if (status === 200 && body !== undefined) return null
  const { error } = (typeof body === 'object' && body !== null ? body : {}) as { error?: { code?: unknown } }
  const own = /^[\w/.-]{1,60}$/.test(String(error?.code ?? '')) ? String(error!.code) : ''
  const no = (code: string, message: string) => new SaidNo('refused', code, message, own)
  if (status === 401) return no('no_login', 'SAP does not take the sign-in of this connection any more.')
  if (status === 403) return no('no_access', `SAP says that the account may not use this service${own && ` (${own})`}.`)
  if (status === 404) return no('no_table', `SAP has nothing at this address, or nobody has switched the service on${own && ` (${own})`}.`)
  if (status >= 500) return no('bad_query', `SAP could not answer this question (HTTP ${status}${own && `, ${own}`}). Its administrator finds the reason in the error log of SAP Gateway.`)
  return no('bad_query', `SAP did not take the question (HTTP ${status}${own && `, ${own}`}).`)
}
