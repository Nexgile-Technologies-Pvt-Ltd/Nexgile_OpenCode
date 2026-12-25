/**
 * The file that a person exported from a gateway or a log system (IMP-4): its columns, what each of them is, and those that
 * may not be there. A file with a column of personal data or of secrets is refused as a whole and nothing of it is kept, so
 * that nobody uploads it out of habit; the person takes the column out in the system the file comes from. Pure.
 */
import { API_CALLER_LIMITS, API_LOG_COLUMNS, type ApiLogColumn, type ApiLogColumns, type ApiLogFault, type ApiLogPersonal } from '@nexgile/platform-client'
import { headingKind, isPhoneWithCountry, personalColumn, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { foldTitle, readTableSheets, sheetTable, TableFileFault, type RawRow, type RawSheet } from '../../knowledge/convert/table-file.ts'

const L = API_CALLER_LIMITS
const PART_BYTES = 64 * 1024 * 1024

export class ApiLogRefused extends Error {
  constructor(
    readonly fault: ApiLogFault,
    readonly at: { column?: string; columns?: readonly string[]; count?: number; max?: number } = {},
  ) {
    super(fault)
  }
}

export interface LogTable {
  sheets: Array<{ name: string; rows: number; isRead: boolean }>
  columns: string[]
  rows: RawRow[]
}

export function readLogFile(bytes: Uint8Array, sheet?: string): LogTable {
  if (bytes.length > L.fileBytes) throw new ApiLogRefused('too_large')
  let found: RawSheet[]
  try {
    found = readTableSheets(bytes, { cells: L.cells, csvRows: L.rows + 2, partBytes: PART_BYTES })
  } catch (err) {
    throw err instanceof TableFileFault ? new ApiLogRefused(err.fault) : err
  }
  const tables = found.slice(0, L.sheets).flatMap((s) => {
    const table = sheetTable(s, { columnChars: L.columnChars, cells: L.cells })
    return table && table.rows.length > 0 ? [{ sheet: s, ...table }] : []
  })
  if (tables.length === 0) throw new ApiLogRefused(found.some((s) => sheetTable(s, { columnChars: L.columnChars, cells: 0 })) ? 'no_rows' : found[0]!.name === null ? 'one_column' : 'empty')
  const read = sheet === undefined ? (tables.find((t) => !t.sheet.hidden) ?? tables[0]!) : tables.find((t) => t.sheet.name === sheet)
  if (!read) throw new ApiLogRefused('sheet_unknown')
  if (read.columns.length > L.columns) throw new ApiLogRefused('too_many_columns', { count: read.columns.length, max: L.columns })
  if (read.rows.length > L.rows) throw new ApiLogRefused('too_many_rows', { max: L.rows })
  if (read.sheet.isStopped) throw new ApiLogRefused(read.sheet.name === null ? 'too_many_rows' : 'too_large', { max: L.rows })
  return { sheets: tables.flatMap((t) => (t.sheet.name === null ? [] : [{ name: t.sheet.name, rows: t.rows.length, isRead: t === read }])), columns: read.columns, rows: read.rows }
}

// ---- what a column is ----

/** By their headings without case and signs, the first that the file has: as gateways and log systems name them. */
const HEADINGS: Readonly<Record<ApiLogColumn, readonly string[]>> = {
  route: ['route', 'routetemplate', 'resourcepath', 'resource', 'pathtemplate', 'httproute', 'operation', 'endpoint', 'path', 'urlpath', 'uri', 'requestpath', 'requesturi', 'url', 'request', 'proxypath', 'pathsuffix'],
  method: ['method', 'httpmethod', 'requestmethod', 'verb', 'requestverb'],
  caller: ['caller', 'client', 'clientname', 'consumer', 'consumername', 'keyname', 'apikeyname', 'apikey', 'apikeyid', 'key', 'application', 'applicationname', 'app', 'appname', 'developerapp', 'subscription', 'subscriptionname', 'apimsubscriptionid', 'subscriptionid', 'clientid', 'product', 'service', 'source', 'range', 'network', 'subnet'],
  calls: ['calls', 'count', 'requests', 'requestcount', 'numberofcalls', 'hits', 'total', 'totalcalls', 'number', 'messagecount', 'c'],
  lastSeen: ['lastseen', 'lastcall', 'lastcalled', 'lastrequest', 'lastused', 'last', 'latest', 'maxtime', 'maxtimestamp', 'lasttime', 'timestamp', 'time', 'date', 'day'],
}
/** `/orders/{id}`, `GET /orders/4711`. */
const ROUTE_VALUE = /^(?:[A-Za-z]{3,7}\s+)?\/\S*$/
const signless = (name: string) => name.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** The columns that a person chose, in the file's own spelling, or what the headings say, for the route also the values. Throws for one that the file does not have. */
export function logColumns(table: Pick<LogTable, 'columns' | 'rows'>, given: ApiLogColumns): ApiLogColumns {
  const out: ApiLogColumns = {}
  const taken = new Set<string>()
  if (Object.values(given).some((name) => name !== undefined)) {
    const own = new Map(table.columns.map((name) => [foldTitle(name), name]))
    for (const column of API_LOG_COLUMNS) {
      const wanted = given[column]
      if (wanted === undefined) continue
      const name = own.get(foldTitle(wanted))
      if (name === undefined) throw new ApiLogRefused('column_unknown', { column: wanted })
      if (taken.has(name)) throw new ApiLogRefused('column_twice', { column: name })
      taken.add(name)
      out[column] = name
    }
    return out
  }
  const names = table.columns.map(signless)
  for (const column of API_LOG_COLUMNS) {
    const at = HEADINGS[column].map((name) => names.findIndex((own, i) => own === name && !taken.has(table.columns[i]!))).find((i) => i >= 0)
    if (at === undefined) continue
    taken.add(table.columns[at]!)
    out[column] = table.columns[at]!
  }
  // `Called path`, `Aufgerufene Adresse`: the one column whose values are addresses
  if (out.route === undefined) {
    const paths = table.columns.filter((name, at) => !taken.has(name) && table.rows.length > 0 && table.rows.every((row) => ROUTE_VALUE.test(row.cells[at]!.trim())))
    if (paths.length === 1) out.route = paths[0]!
  }
  return out
}

// ---- what may not be there ----

/** Accounts of people: `user_name`, `User ID`, `login`, `remote_user`, and what a mobile network calls them by (`IMSI`, `MSISDN`). */
const USER = /^(?:(?:end|remote|auth(?:enticated)?|request|iam|login|sso) ?)?users?(?: ?(?:names?|ids?|e?mails?|arn|accounts?|principals?))?$|^(?:log ?(?:in|on)s?|upn|sam ?account ?name|principal(?: ?(?:id|name))?|sub|subject|employee(?: ?(?:id|no|number))?|personnel ?number|account ?names?|members?(?: ?ids?)?|persons?|people|benutzer(?:name|kennung)?|mitarbeiter(?:nummer)?|utilisateurs?|identifiant|usuarios?|(?:subscriber|abonnent)(?: ?(?:id|no|number|name))?|imsi|supi|msisdn|gpsi|imei)$/
const headingWords = (heading: string) => heading.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::\d{1,5})?(?:\/32)?$/
/** One address of a network, not a range of them: `203.0.113.7`, `2001:db8::7`; not `203.0.113.0/24`, `203.0.113.*`. */
export function isWholeAddress(value: string): boolean {
  const four = IPV4.exec(value.trim())
  if (four) return four.slice(1, 5).every((part) => Number(part) <= 255)
  const six = /^\[?([0-9a-f:.]+)\]?(?::\d{1,5})?(?:\/128)?$/i.exec(value.trim())?.[1]
  return six !== undefined && six.split(':').length > 2 && !six.includes(':::') && six.length <= 45
}

const KINDS: Readonly<Partial<Record<PersonalDataKind, ApiLogPersonal>>> = { person_name: 'person' }
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** A long word of letters and digits without a space: a key itself, not what it is called. */
const isKeyItself = (value: string) => /^(?=[^\d]*\d)(?=[^a-z]*[a-z])[\w+/=-]{28,}$/i.test(value) && !UUID.test(value) && !isPath(value)
/** An address, under a heading that nobody knows for a route's: `/shop/v2/orders/4711/lines`, `shop/v2/orders/4711`. */
const isPath = (value: string) => /^\/[\w-]+\/|^(?:[\w-]+\/){2,}/.test(value)
const SECRET = /(?:^| )(?:password|passwd|secret|token|authorization|bearer|credential)s?$/

/** Which columns hold something of a person, or a secret, by the heading and the values. */
export function personalColumns(table: Pick<LogTable, 'columns' | 'rows'>, columns: ApiLogColumns): Array<{ column: string; kind: ApiLogPersonal }> {
  return table.columns.flatMap((name, at) => {
    const values = [...new Set(table.rows.map((row) => row.cells[at]!.trim()).filter((v) => v !== ''))]
    if (values.length === 0) return []
    const words = headingWords(name)
    const share = (test: (value: string) => boolean) => values.filter(test).length / values.length
    const isCaller = name === columns.caller
    const all = values.join('\n')
    const found = ((): ApiLogPersonal | null => {
      if (USER.test(words)) return 'person'
      // one of many is enough where each value is somebody who calls
      const addresses = share(isWholeAddress)
      if (isCaller ? addresses > 0 : addresses >= 0.5) return 'ip_address'
      // also of two people: `personalColumn` waits for a third value
      const emails = share((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
      if (isCaller ? emails > 0 : emails >= 0.5) return 'email'
      const phones = share(isPhoneWithCountry)
      if (isCaller ? phones > 0 : phones >= 0.5) return 'phone'
      const kind = name === columns.route || name === columns.calls || name === columns.lastSeen ? null : personalColumn(name, values)
      // `Partner Portal` under `Client name` looks like a person's name and is none: who calls has to have a name
      if (kind && !(isCaller && kind === 'person_name')) return KINDS[kind] ?? (kind as ApiLogPersonal)
      if (!isCaller && headingKind(name)?.kind === 'person_name') return 'person'
      if (SECRET.test(words) || redactSecretsInText(all) !== all) return 'secret'
      return name !== columns.route && share(isKeyItself) >= 0.5 ? 'secret' : null
    })()
    return found ? [{ column: name, kind: found }] : []
  })
}
