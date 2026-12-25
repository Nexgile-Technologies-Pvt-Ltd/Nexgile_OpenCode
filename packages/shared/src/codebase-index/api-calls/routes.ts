/**
 * Which route of an API an address names (IMP-4). An address in code is rarely whole: its start comes from a setting, and
 * its values are filled in when it runs. So a route is compared from its end, and what stands in front has to be the start
 * of the API's own addresses, or nothing that speaks against it.
 */

/** What an address holds where its value is not known. */
export const UNKNOWN = '\u0000'

export interface ApiRoute {
  /** Lower case. */
  method: string
  path: string
  operationId: string | null
  /** The parameters of its path that take only numbers: `id` of `/items/{id}`. */
  numbers?: readonly string[]
}

export interface ApiDescription {
  /** The words the API is called by: its title, its file. */
  names: readonly string[]
  /** Its addresses as the description gives them: `https://api.example.com/v2`, `/v2`. */
  servers: readonly string[]
  routes: readonly ApiRoute[]
}

/** Words of a name that say nothing of the API. */
const PLAIN_WORDS: ReadonlySet<string> = new Set([
  'api', 'apis', 'rest', 'http', 'https', 'openapi', 'swagger', 'yaml', 'yml', 'json', 'the', 'and', 'for', 'service', 'services', 'server', 'web', 'public', 'internal', 'external',
  'v1', 'v2', 'v3', 'v4', 'spec', 'contract', 'backend', 'gateway', 'our', 'my', 'main', 'new', 'app', 'example', 'com', 'org', 'net', 'test', 'local', 'localhost', 'prod', 'dev', 'url',
])

const singular = (word: string): string => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word)

/** The words of a name, however it is written: `OrdersServiceUrl` is order, service, url. */
export function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .filter(w => w.length > 2 && !PLAIN_WORDS.has(w) && !/^\d+$/.test(w))
    .map(singular)
}

/** Segments that any API puts in front of its routes. */
const NEUTRAL = /^(?:api|apis|rest|v\d+(?:\.\d+)*|public|internal|gateway|gw|service|services|web)$/i

/** Segments that say which API and which version of it, and that a client's own function often adds: `call('/orders/1')` for `/api/2/orders/1`. */
const LEAD = /^(?:api|apis|rest|v\d+(?:\.\d+)*|\d+)$/i

/** This machine, and the names that descriptions have in place of a real one. */
const NO_HOST = /^(?:localhost$|127\.|0\.0\.0\.0$|\[)|(?:^|\.)(?:example\.(?:com|org|net)|example|localhost)$/i

interface PreparedRoute {
  route: ApiRoute
  index: number
  /** null: a parameter. */
  segments: Array<string | null>
  /** The places in `segments` that take only a number. */
  numbers: ReadonlySet<number>
  words: number
  /** Segments at its start that an address can leave to who calls it. */
  lead: number
}

export interface Address {
  /** Without port; null: none is written, UNKNOWN: its value is not known. */
  host: string | null
  /** null: a value; the empty ones left out. */
  segments: Array<string | null>
  /** The address starts with a value that is not known: a host, a path, or both. */
  isOpen: boolean
  /** Written as servers write a route: `/orders/:id`, `/orders/<id>`, `/orders/**`. */
  isPattern: boolean
  /** Its start comes from a setting, which has another host on each system the program runs on. */
  isConfigured: boolean
  /** Written from the root (`/orders/1`), not as `orders/1`, which can be a topic, a file or a key as well. */
  isRooted: boolean
}

export function addressOf(raw: string, { isPattern = false, isConfigured = false } = {}): Address | null {
  let text = raw.trim().replace(/[?#].*$/s, '')
  // "GET /orders/{id}", as some clients write it
  text = text.replace(/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(?=[/\u0000])/, '')
  if (text === '' || /\s/.test(text) || text.length > 1_000) return null
  // postgres://…/events is no address of an API
  if (/^(?!(?:https?|wss?|grpcs?):)[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null
  let host: string | null = null
  const absolute = /^(?:[a-z][a-z0-9+.-]*:|\u0000:?)?\/\/([^/]*)(.*)$/i.exec(text)
  let isOpen = false
  if (absolute) {
    host = absolute[1]!.replace(/^[^@]*@/, '').replace(/:[\d\u0000]*$/, '')
    text = absolute[2]!
    if (host.includes(UNKNOWN)) isOpen = true
  } else if (text.startsWith(UNKNOWN)) {
    isOpen = true
    text = text.replace(/^\u0000+/, '/')
  } else if (/^[\w.-]+:\d{2,5}(?=\/)/.test(text)) {
    host = text.slice(0, text.indexOf(':'))
    text = text.slice(text.indexOf('/'))
  } else if (!/^[/\w.~-]/.test(text)) return null
  const parts = text.split('/').filter(s => s !== '' && s !== '.')
  if (parts.some(s => /[<>|"'\\^`,;]/.test(s))) return null
  return {
    host,
    segments: parts.map(s => (s.includes(UNKNOWN) ? null : decoded(s))),
    isOpen,
    isPattern: isPattern || parts.some(s => /^\*+$/.test(s)),
    isConfigured,
    isRooted: text.startsWith('/'),
  }
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/** A value written in the address where the route has a parameter: a number, an id, a short code. */
const isValue = (segment: string): boolean => /\d/.test(segment) || segment.length <= 2 || segment.startsWith('{') || segment.startsWith('@')

/** A word where the route takes a number: `/items/search` is not `/items/{id}` when `id` is one. */
const isWord = (segment: string): boolean => !/\d/.test(segment) && !/^[{@]/.test(segment)

export interface RouteMatch {
  route: number
  /** The address says all that the route's path says, and nothing speaks against it. */
  isWhole: boolean
  /** Its host or the start of its path is one of the API's own. */
  isOwn: boolean
}

export class Routes {
  private readonly prepared: PreparedRoute[]
  private readonly byLast = new Map<string, PreparedRoute[]>()
  private readonly hosts = new Set<string>()
  private readonly bases: string[][] = []
  readonly words: ReadonlySet<string>

  constructor(private readonly api: ApiDescription) {
    this.prepared = api.routes.map((route, index) => {
      const written = route.path.replace(/[?#].*$/, '').split('/').filter(Boolean)
      const segments = written.map(s => (/\{[^{}]*\}/.test(s) ? null : s))
      const numbers = new Set(written.flatMap((s, i) => (route.numbers?.some(name => s === `{${name}}`) ? [i] : [])))
      const rest = segments.findIndex(s => s === null || !LEAD.test(s))
      return { route, index, segments, numbers, words: segments.filter(s => s !== null).length, lead: Math.max(rest, 0) }
    })
    // a route of values only (`/{id}`) cannot be told from any other address
    for (const p of this.prepared) {
      if (p.words === 0) continue
      const last = p.segments.at(-1)?.toLowerCase() ?? UNKNOWN
      this.byLast.set(last, [...(this.byLast.get(last) ?? []), p])
    }
    for (const server of api.servers) {
      const at = addressOf(server.replace(/\{[^{}]*\}/g, UNKNOWN))
      if (!at) continue
      if (at.host && !at.host.includes(UNKNOWN) && !NO_HOST.test(at.host)) this.hosts.add(at.host.toLowerCase())
      const base = at.segments.filter(s => s !== null)
      if (base.length > 0) this.bases.push(base)
    }
    this.words = new Set(api.names.flatMap(wordsOf))
  }

  /** The routes nobody can look for: they have no word of their own. */
  get unnamed(): number[] {
    return this.prepared.filter(p => p.words === 0).map(p => p.index)
  }

  /** Words to look for in a file before it is read closely: one of each route. */
  get needles(): string[] {
    return [...new Set(this.prepared.flatMap(p => p.segments.filter(s => s !== null).sort((a, b) => b.length - a.length).slice(0, 1)))]
  }

  /** Whether an address is the end of a route, whose start another setting or constant has: `/_search` of `/orders/v1/_search`. */
  isEnd({ host, isOpen, segments }: Address): boolean {
    if (host !== null || isOpen || segments.length === 0 || segments.some(s => s === null)) return false
    return this.prepared.some(p => p.segments.length > segments.length && segments.every((s, i) => p.segments[p.segments.length - segments.length + i]?.toLowerCase() === s!.toLowerCase()))
  }

  isNamedBy(text: string | null): boolean {
    return text !== null && this.words.size > 0 && wordsOf(text).some(w => this.words.has(w))
  }

  method(index: number): string {
    return this.api.routes[index]!.method
  }

  /** The routes with the most words in common with the address, for one method or every one. */
  match(address: Address, method: string | null): RouteMatch[] {
    const { segments } = address
    const last = segments.at(-1)
    if (last === undefined) return []
    const near = last === null ? this.prepared.filter(p => p.words > 0) : [...(this.byLast.get(last.toLowerCase()) ?? []), ...(this.byLast.get(UNKNOWN) ?? [])]
    let best: Array<{ p: PreparedRoute; isWhole: boolean; isOwn: boolean; score: number }> = []
    // `call('/orders/1')`: the function that is called can add the host and `/api/2`, and only a guess is made of it
    const hasOpenStart = address.isRooted && (address.host === null || address.isOpen)
    const ways = near.flatMap(p => (hasOpenStart && p.lead > 0 ? [{ p, wanted: p.segments }, { p, wanted: p.segments.slice(p.lead) }] : [{ p, wanted: p.segments }]))
    for (const { p, wanted } of ways) {
      if (method !== null && p.route.method !== method) continue
      const before = segments.length - wanted.length
      if (before < 0) continue
      let same = 0
      let open = 0
      let odd = 0
      // `/catalogBrands` for `/catalogbrands`: some servers take both, others do not
      let bent = 0
      const skipped = p.segments.length - wanted.length
      const fits = wanted.every((want, i) => {
        const has = segments[before + i]!
        if (want === null) {
          if (has !== null && p.numbers.has(skipped + i) && isWord(has)) return false
          if (has !== null && !isValue(has)) odd++
          return true
        }
        if (has === null) open++
        else if (has.toLowerCase() === want.toLowerCase()) {
          same++
          if (has !== want) bent++
        } else return false
        return true
      })
      if (!fits || same === 0) continue
      // one word in common, a word where the route has a value and a value where the route has a word: `/records/inFull/${id}`
      // is not `/records/{id}/history` (#1303)
      if (odd > 0 && open > 0 && same < odd + open) continue
      const front = this.front(segments.slice(0, before), address)
      if (front === null) continue
      // `/orders/{id}/{line}/state` is not `/orders/{id}/state`: its `orders` stands in front of the place where the route has it
      if (open > 0 && wanted.some((want, i) => want !== null && segments[before + i] === null && segments.slice(0, before).some(s => s?.toLowerCase() === want.toLowerCase()))) continue
      // more words in common first; a route that is longer says more; what does not quite fit says less
      const score = same * 100 + wanted.length * 10 - open * 45 - odd * 30 - bent * 20 + (front.isOwn ? 5 : 0)
      const isAll = wanted.length === p.segments.length
      const found = { p, score, isWhole: isAll && open === 0 && odd === 0 && bent === 0 && front.isKnown, isOwn: front.isOwn }
      if (best.length === 0 || score > best[0]!.score) best = [found]
      else if (score === best[0]!.score) best.push(found)
    }
    return best.map(b => ({ route: b.p.index, isWhole: b.isWhole, isOwn: b.isOwn }))
  }

  /** What stands in front of a route: null when it belongs to another one. */
  private front(before: Array<string | null>, { host, isOpen, isConfigured }: Address): { isKnown: boolean; isOwn: boolean } | null {
    const isOwnHost = host !== null && (this.hosts.has(host.toLowerCase()) || this.isNamedBy(host))
    const isOther = host !== null && !host.includes(UNKNOWN) && host.includes('.') && !NO_HOST.test(host)
    if (isOther && !isOwnHost && !isConfigured && this.hosts.size > 0 && !this.isSameSite(host)) return null
    if (before.length === 0) {
      // the description has a path in front of its routes, and the address, which is whole, has none
      const lacksBase = host !== null && !isOpen && this.bases.length > 0 && !isOwnHost
      return { isKnown: !lacksBase, isOwn: isOwnHost }
    }
    const isBase = this.bases.some(base => base.length >= before.length && before.every((s, i) => s === base[base.length - before.length + i]))
    if (isBase) return { isKnown: true, isOwn: true }
    const named = before.some(s => s !== null && this.isNamedBy(s))
    if (before.every((s, i) => (s === null ? i === 0 : NEUTRAL.test(s) || this.isNamedBy(s)))) return { isKnown: before.every(s => s !== null), isOwn: isOwnHost || named }
    return null
  }

  /** Another host of the same company: its staging system, a new name. */
  private isSameSite(host: string): boolean {
    const site = (h: string) => h.toLowerCase().split('.').slice(-2).join('.')
    return [...this.hosts].some(h => site(h) === site(host))
  }
}
