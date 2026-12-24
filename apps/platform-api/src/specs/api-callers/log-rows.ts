/**
 * The rows of a log's summary as callers of an API's routes (IMP-4). A log has routes as the gateway knows them
 * (`/orders/{id}`, `/orders/:id`) or addresses as they were called (`/v1/orders/8157?expand=lines`): both are matched to the
 * routes of the contract, by method and by segments, the more words the better, and without regard to capitals. What fits no route is counted, and shown to
 * the person who imports, without its values. Pure.
 */
import { API_CALLER_LIMITS, type API_LOG_DATES, type ApiLogColumns } from '@nexgile/platform-client'
import type { SurfaceRoute } from '@nexgile/spec-model/contracts/surface'
import { ApiLogRefused, type LogTable } from './log-file.ts'

const L = API_CALLER_LIMITS

// ---- days ----

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const day = (year: number, month: number, date: number): string | null => {
  const full = year < 100 ? 2000 + year : year
  const at = new Date(Date.UTC(full, month - 1, date))
  return full >= 2000 && full < 2100 && at.getUTCMonth() === month - 1 && at.getUTCDate() === date ? at.toISOString().slice(0, 10) : null
}
type Order = (typeof API_LOG_DATES)[number]

/** `03/04/2026`: its two first numbers, which only the other rows, or a person, can tell apart. */
const NUMBERS = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})(?:[ T,].*)?$/

/** The calendar day of a time as logs write it, in the zone that it is written in; null for one that cannot be read. */
export function readDay(text: string, order: Order): string | null {
  const value = text.trim()
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T].*)?$/.exec(value)
  if (iso) return day(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const dots = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})(?:[ T,].*)?$/.exec(value)
  if (dots) return day(Number(dots[3]), Number(dots[2]), Number(dots[1]))
  const numbers = NUMBERS.exec(value)
  if (numbers) {
    const [first, second, year] = [Number(numbers[1]), Number(numbers[2]), Number(numbers[3])]
    return order === 'day_first' ? day(year, second, first) : day(year, first, second)
  }
  // 23/Dec/2026:16:00:00 +0000, 23 Dec 2026, Wed, 23 Dec 2026 …
  const named = /^(?:[a-z]{3,9},? +)?(\d{1,2})[ /-]([a-z]{3,9})\.?[ /-](\d{4})(?:[ :,T].*)?$/i.exec(value)
  if (named) return day(Number(named[3]), MONTHS.indexOf(named[2]!.slice(0, 3).toLowerCase()) + 1, Number(named[1]))
  const american = /^(?:[a-z]{3,9},? +)?([a-z]{3,9})\.? (\d{1,2}),? (\d{4})(?:[ ,T].*)?$/i.exec(value)
  if (american) return day(Number(american[3]), MONTHS.indexOf(american[1]!.slice(0, 3).toLowerCase()) + 1, Number(american[2]))
  // seconds, or milliseconds, since 1970
  if (/^\d{10}(?:\.\d+)?$/.test(value) || /^\d{13}$/.test(value)) return new Date(Number(value) * (value.length === 13 ? 1 : 1000)).toISOString().slice(0, 10)
  return null
}

/** How the days of a column are written, as far as the numbers say: 23 is no month. */
export function dayOrder(values: readonly string[]): 'clear' | 'ambiguous' | Order {
  let seen = false
  for (const value of values) {
    const numbers = NUMBERS.exec(value.trim())
    if (!numbers) continue
    if (Number(numbers[1]) > 12) return 'day_first'
    if (Number(numbers[2]) > 12) return 'month_first'
    seen ||= numbers[1] !== numbers[2]
  }
  return seen ? 'ambiguous' : 'clear'
}

/** `1,204,331`, `1.204.331`, `1 204 331`, `1.2e6`; null for what is no number of calls. */
export function readCount(text: string): number | null {
  const value = text.trim().replace(/[\s\u00a0\u202f'’]/g, '')
  const plain = /^\d{1,3}(?:([.,])\d{3})(?:\1\d{3})*$/.test(value) ? value.replace(/[.,]/g, '') : value.replace(/^(\d+),(\d+)$/, '$1.$2')
  const count = /^\d+(?:\.\d+)?(?:e\+?\d{1,2})?$/i.test(plain) ? Math.round(Number(plain)) : null
  return count !== null && count <= Number.MAX_SAFE_INTEGER ? count : null
}

// ---- routes ----

interface Template {
  key: string
  /** A word of the path, or what its parameter takes. */
  segments: Array<Word | 'anything' | 'number'>
  words: number
}
interface Word {
  exact: string
  folded: string
}
/** A parameter as gateways and servers write it. */
const PARAMETER = /^(?:\{.*\}|:[\w-]+|<.*>|\*+|\$\{?.*\}?)$/

const segmentsOf = (path: string) => path.split('/').filter((s) => s !== '')
const METHOD = /^(get|post|put|patch|delete|head|options|trace|query|connect|any|all)$/i

function pathOf(text: string): string {
  const bare = text.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '').replace(/[?#].*$/s, '')
  return bare
}
const decoded = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export interface LoggedRoute {
  method: string | null
  segments: string[]
  /** The cell itself, for a channel. */
  text: string
}

/** `GET /v1/orders/8157?x=1 HTTP/1.1`, `https://api.example.com/orders`, `/orders/:id`; null for a cell without a route. */
export function loggedRoute(cell: string, method: string | undefined): LoggedRoute | null {
  let text = cell.trim().replace(/^"|"$/g, '').replace(/ HTTP\/[\d.]+$/i, '')
  if (text === '' || text === '-') return null
  const first = /^(\S+)\s+(.+)$/.exec(text)
  let verb = method?.trim().toLowerCase() ?? ''
  if (first && METHOD.test(first[1]!)) {
    verb ||= first[1]!.toLowerCase()
    text = first[2]!.trim()
  }
  return { method: METHOD.test(verb) && !/^(?:any|all)$/.test(verb) ? verb : null, segments: segmentsOf(pathOf(text)).map(decoded), text }
}

/** The routes of a contract to match with. */
export class RouteTable {
  private readonly byMethod = new Map<string, Map<number, Template[]>>()
  private readonly channels: Array<{ key: string; pattern: RegExp; direction: string }> = []

  constructor(routes: readonly SurfaceRoute[]) {
    for (const route of routes) {
      if (route.method === null) {
        const pattern = route.path.split(/\{[^{}]*\}/).map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')).join('[^/]+')
        this.channels.push({ key: route.key, pattern: new RegExp(`^${pattern}$`), direction: route.id.split(' ', 1)[0]! })
        continue
      }
      const segments = segmentsOf(route.path).map((s) => {
        const parameter = /\{([^{}]*)\}/.exec(s)
        if (parameter) return s === parameter[0] && route.numbers?.includes(parameter[1]!) ? 'number' : 'anything'
        return { exact: s, folded: s.toLowerCase() }
      })
      const template = { key: route.key, segments, words: segments.filter((s) => typeof s === 'object').length }
      const lengths = this.byMethod.get(route.method) ?? new Map<number, Template[]>()
      this.byMethod.set(route.method, lengths)
      lengths.set(segments.length, [...(lengths.get(segments.length) ?? []), template])
    }
  }

  /** The key of the route; without a method only where the path has one route. */
  match(route: LoggedRoute, drop = 0): string | null {
    if (this.channels.length > 0) return this.channel(route)
    const segments = route.segments.slice(drop)
    const folded = segments.map((s) => s.toLowerCase())
    const methods = route.method === null ? [...this.byMethod.keys()] : [route.method]
    const found = methods.flatMap((method) => {
      let best: { template: Template; fit: Fit } | null = null
      for (const template of this.byMethod.get(method)?.get(segments.length) ?? []) {
        const fit = fitOf(template, segments, folded)
        if (fit !== null && (best === null || fit > best.fit || (fit === best.fit && template.words > best.template.words))) best = { template, fit }
      }
      return best ? [best.template.key] : []
    })
    return found.length === 1 ? found[0]! : null
  }

  private channel({ text, method: _ }: LoggedRoute): string | null {
    const said = /^(sends|receives)\s+(.+)$/.exec(text)
    const address = said ? said[2]! : text
    const found = this.channels.filter((c) => (!said || c.direction === said[1]) && (c.pattern.test(address) || c.key === address))
    return found[0]?.key ?? null
  }
}

/**
 * How well an address fits a route, the higher the better: its words are there as they are written; they are there in other
 * capitals, which many servers take for the same route (ASP.NET, IIS); a word stands where the route takes a number, as `items/by`
 * for `items/{id}`, which is no more than the only one left.
 */
const FIT = { exact: 2, folded: 1, notANumber: 0 } as const
type Fit = (typeof FIT)[keyof typeof FIT]

function fitOf(template: Template, segments: readonly string[], folded: readonly string[]): Fit | null {
  let fit: Fit = FIT.exact
  for (const [i, want] of template.segments.entries()) {
    const has = segments[i]!
    if (want === 'anything') continue
    if (want === 'number') {
      if (!/\d/.test(has) && !PARAMETER.test(has)) fit = FIT.notANumber
    } else if (isMasked(want.exact, has)) continue
    else if (want.folded !== folded[i] || PARAMETER.test(has)) return null
    else if (want.exact !== has) fit = Math.min(fit, FIT.folded) as Fit
  }
  return fit
}

/** The `2` of `/api/2/orders`, where the query that made the table replaced every number by `{id}`. */
const isMasked = (want: string, has: string): boolean => /^\d+$/.test(want) && PARAMETER.test(has)

/** What stands in front of the routes: a path the person gave, or those of the contract's own addresses. */
export const prefixesOf = (servers: readonly string[], given: string | undefined): string[][] =>
  [...(given === undefined ? [] : [given]), ...servers.map((s) => pathOf(s).replace(/\{[^{}]*\}/g, '*')), '']
    .map(segmentsOf)
    .filter((p, i, all) => all.findIndex((q) => q.join('/') === p.join('/')) === i)

const startsWith = (segments: readonly string[], prefix: readonly string[]) => prefix.length <= segments.length && prefix.every((p, i) => p === '*' || p.toLowerCase() === segments[i]!.toLowerCase() || isMasked(p, segments[i]!))

/** A value in an address that nobody needs to see: a number, an id, anything with an @. */
const VALUE = /\d|@|%|^.{33,}$/
const shownRoute = ({ method, segments, text }: LoggedRoute, isChannel: boolean) =>
  (isChannel ? text : `${method === null ? '' : `${method.toUpperCase()} `}/${segments.map((s) => (PARAMETER.test(s) || (VALUE.test(s) && !/^v\d+$/i.test(s)) ? '{…}' : s)).join('/')}`).replace(/\p{Cc}/gu, ' ').slice(0, 200)

export interface LoggedCaller {
  route: string
  caller: string
  calls: number | null
  lastSeen: string
}
export interface ReadLog {
  /** Sorted by route and caller. */
  callers: LoggedCaller[]
  counts: { rows: number; matched: number; unmatched: number; leftOut: number; routes: number; callers: number }
  days: { first: string; last: string; order: ReturnType<typeof dayOrder> } | null
  unmatched: Array<{ route: string; rows: number }>
  prefix: string | null
}

/** Rows are looked at with a prefix that nobody gave only where it helps this many times more of them. */
const MORE_WITH_PREFIX = 2
const PREFIX_SEGMENTS = 4

/** Reads the rows; `columns` has the route, the caller and the day. */
export function readLogRows(table: LogTable, columns: ApiLogColumns, api: { routes: readonly SurfaceRoute[]; servers: readonly string[] }, given: { prefix?: string | undefined; dates?: Order | undefined }): ReadLog {
  const place = (name: string | undefined) => (name === undefined ? -1 : table.columns.indexOf(name))
  const at = { route: place(columns.route), method: place(columns.method), caller: place(columns.caller), calls: place(columns.calls), lastSeen: place(columns.lastSeen) }
  const cell = (row: LogTable['rows'][number], column: number) => (column < 0 ? '' : row.cells[column]!)
  const order = dayOrder(table.rows.map((row) => cell(row, at.lastSeen)))
  const reading: Order = given.dates ?? (order === 'month_first' ? 'month_first' : 'day_first')

  const routes = new RouteTable(api.routes)
  const isChannel = api.routes.some((r) => r.method === null)
  /** Rows by the route as it is written: thousands of rows have the same few. */
  const written = new Map<string, { route: LoggedRoute; rows: number }>()
  let leftOut = 0
  const rows: Array<{ written: string; caller: string; calls: number | null; day: string }> = []
  let first: string | null = null
  let last: string | null = null
  for (const row of table.rows) {
    const route = loggedRoute(cell(row, at.route), at.method < 0 ? undefined : cell(row, at.method))
    const caller = cell(row, at.caller).replace(/[\s\p{Cc}]+/gu, ' ').trim()
    const seen = readDay(cell(row, at.lastSeen), reading)
    if (!route || caller === '' || caller === '-' || seen === null) {
      leftOut++
      continue
    }
    if (first === null || seen < first) first = seen
    if (last === null || seen > last) last = seen
    const key = `${route.method ?? ''} ${isChannel ? route.text : route.segments.join('/')}`
    const known = written.get(key)
    if (known) known.rows++
    else written.set(key, { route, rows: 1 })
    rows.push({ written: key, caller: Array.from(caller).slice(0, L.nameChars).join(''), calls: readCount(cell(row, at.calls)), day: seen })
  }

  const matchAll = (prefixes: readonly string[][]) => {
    const found = new Map<string, string>()
    let matched = 0
    for (const [key, { route, rows: n }] of written) {
      const hit = prefixes.filter((p) => startsWith(route.segments, p)).map((p) => routes.match(route, p.length)).find((r) => r !== null)
      if (!hit) continue
      found.set(key, hit)
      matched += n
    }
    return { found, matched }
  }
  const known = prefixesOf(api.servers, given.prefix)
  let best = matchAll(known)
  let prefix = given.prefix ?? null
  if (given.prefix === undefined && !isChannel && best.matched * MORE_WITH_PREFIX < rows.length) {
    const starts = new Map<string, number>()
    for (const { route, rows: n } of written.values())
      for (let drop = 1; drop <= Math.min(PREFIX_SEGMENTS, route.segments.length - 1); drop++) {
        if (routes.match(route, drop) === null) continue
        const start = route.segments.slice(0, drop).join('/')
        starts.set(start, (starts.get(start) ?? 0) + n)
      }
    const [likely] = [...starts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)
    if (likely) {
      const more = matchAll([likely[0].split('/'), ...known])
      if (more.matched >= best.matched * MORE_WITH_PREFIX) {
        best = more
        prefix = `/${likely[0]}`
      }
    }
  }

  const pairs = new Map<string, LoggedCaller>()
  for (const row of rows) {
    const route = best.found.get(row.written)
    if (route === undefined) continue
    const key = `${route}\u0000${row.caller}`
    const pair = pairs.get(key)
    if (!pair) pairs.set(key, { route, caller: row.caller, calls: row.calls, lastSeen: row.day })
    else {
      if (row.calls !== null) pair.calls = Math.min((pair.calls ?? 0) + row.calls, Number.MAX_SAFE_INTEGER)
      if (row.day > pair.lastSeen) pair.lastSeen = row.day
    }
  }
  if (pairs.size > L.pairs) throw new ApiLogRefused('too_many_callers', { count: pairs.size, max: L.pairs })
  const strange = new Map<string, number>()
  for (const [key, { route, rows: n }] of written) if (!best.found.has(key)) strange.set(shownRoute(route, isChannel), (strange.get(shownRoute(route, isChannel)) ?? 0) + n)
  const callers = [...pairs.values()].sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : a.caller < b.caller ? -1 : 1))
  return {
    callers,
    counts: {
      rows: table.rows.length,
      matched: best.matched,
      unmatched: rows.length - best.matched,
      leftOut,
      routes: new Set(callers.map((c) => c.route)).size,
      callers: new Set(callers.map((c) => c.caller)).size,
    },
    days: first !== null && last !== null ? { first, last, order: given.dates ?? order } : null,
    unmatched: [...strange].map(([route, n]) => ({ route, rows: n })).sort((a, b) => b.rows - a.rows || (a.route < b.route ? -1 : 1)).slice(0, L.unmatched),
    prefix,
  }
}
