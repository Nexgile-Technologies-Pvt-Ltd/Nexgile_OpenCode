/**
 * DBR-8: what one list of calls says of the code of a repository: of each piece how often it was called, that it was not, or
 * nothing. Pure.
 *
 * It errs to the side of "used", since a claim that something is not used costs more than one that is missed:
 *
 * - **Seen** is any call of a name that can be meant: `YEARLY`, `OLD_API.YEARLY` and `SHOP.OLD_API.YEARLY` are all calls of the
 *   routine `YEARLY` of `OLD_API`, and an address with or without what a gateway puts before it is one of the route.
 * - **Not seen** needs more. The list has the name with no call, or it does not have the name although it has others of the same
 *   sort of this repository. A list of jobs says nothing of the programs that they run, and a coverage file nothing of a file that
 *   it does not have. Nor does a list of scripts of the script that it does not have: a repository has some that a person or a build
 *   starts, and a scheduler knows its own. Addresses are of a service: the log of one says nothing of the routes of another in the same repository.
 */
import type { UsageListKind } from '@nexgile/platform-client'
import type { UsageEntry } from './list-file.ts'
import { nameParts, readAddress, VALUE, type Address } from './names.ts'

/** A piece of code as the last look found it. */
export interface Thing {
  name: string
  what: string
  sort: 'route' | 'program' | 'routine' | null
  in: string | null
  file: string
  runs: { name: string; file: string } | null
  /** The folder of the service that a route is of (`''`: the root); null or missing: not known. */
  service?: string | null
}

/** The calls of a piece of code; 0: not seen; -1: the list says nothing of it. */
export const NOTHING_SAID = -1

export interface Said {
  calls: number[]
  /** How many names of the list are in the repository. */
  matched: number
  /** Of addresses, where the repository has several services: the folders of those that the list knows, and how many it does not. */
  services?: { known: string[]; others: number }
}

/** Whether `parts` stand in `all` one after the other; `at` the end of it: only there. */
function has(all: readonly string[], parts: readonly string[], onlyAtEnd = false): boolean {
  if (parts.length === 0 || parts.length > all.length) return false
  for (let from = all.length - parts.length; from >= 0; from--) {
    if (parts.every((part, i) => all[from + i] === part)) return true
    if (onlyAtEnd) return false
  }
  return false
}

const push = <K>(map: Map<K, number[]>, key: K, value: number) => {
  const there = map.get(key)
  if (there) there.push(value)
  else map.set(key, [value])
}
const add = (sum: number, calls: number) => Math.min(sum + calls, 2_000_000_000)

// ── programs and routines ────────────────────────────────────────────────────

function ofNames(things: readonly Thing[], entries: readonly UsageEntry[], kind: 'programs' | 'routines'): Said {
  const sort = kind === 'programs' ? 'program' : 'routine'
  const names = entries.map((entry) => {
    const whole = nameParts(entry.name, kind)
    // a command line: each of its words can be the program
    const words = kind === 'programs' && /\s/.test(entry.name) ? entry.name.split(/\s+/).filter((word) => !word.startsWith('-')).map((word) => nameParts(word, kind)) : []
    return [whole, ...words].filter((parts) => parts.length > 0)
  })
  const byPart = new Map<string, number[]>()
  names.forEach((all, i) => {
    for (const part of new Set(all.flat())) push(byPart, part, i)
  })
  const matched = new Set<number>()
  const spoken = new Set<string>()
  const calls = things.map((thing) => {
    // a list has `digest.py` or `digest`, and a file that nothing reaches is here by its whole name
    const own = nameParts(thing.name, thing.what === 'file' ? 'programs' : 'routines')
    const outer = thing.in === null ? [] : nameParts(thing.in, 'routines')
    const full = [...outer, ...own]
    let said = NOTHING_SAID
    for (const i of new Set([...(byPart.get(own.at(-1) ?? '') ?? []), ...(outer.length > 0 ? (byPart.get(outer.at(-1)!) ?? []) : [])])) {
      const count = entries[i]!.calls
      for (const parts of names[i]!) {
        // its own name, with more or less around it than the code has
        if (has(full, parts, true) || has(parts, full) || (thing.sort !== 'routine' && has(parts, own))) {
          said = add(Math.max(said, 0), count)
          matched.add(i)
          break
        }
        // the package alone: when it was called, nobody knows which of its routines was
        if (outer.length > 0 && has(outer, parts, true)) {
          matched.add(i)
          if (count === 0) said = Math.max(said, 0)
          break
        }
      }
    }
    if (said !== NOTHING_SAID && thing.sort === sort && thing.what !== 'script') spoken.add(kind === 'programs' ? thing.what : sort)
    return said
  })
  const absent = (thing: Thing) => thing.sort === sort && spoken.has(kind === 'programs' ? thing.what : sort)
  // of a package that was called as a whole, "not in the list" says nothing of what is in it
  const packages = new Set([...matched].flatMap((i) => (entries[i]!.calls > 0 ? names[i]!.map((parts) => parts.at(-1)!) : [])))
  return { calls: calls.map((said, i) => (said === NOTHING_SAID && absent(things[i]!) && !(things[i]!.in !== null && packages.has(nameParts(things[i]!.in!, 'routines').at(-1) ?? '')) ? 0 : said)), matched: matched.size }
}

// ── addresses ────────────────────────────────────────────────────────────────

const sameMethod = (route: Address, call: Address) => route.method === null || call.method === null || route.method === call.method || (route.method === 'GET' && call.method === 'HEAD')
const literals = (parts: readonly string[]) => parts.filter((part) => part !== VALUE).length
/**
 * How many words a route and a call share, compared from their ends, since a gateway puts a part before them or takes one away;
 * null where they do not match. A parameter of the route takes any part; a word of it is no value of a call.
 */
function wordsShared(route: readonly string[], call: readonly string[]): number | null {
  let words = 0
  for (let i = 1; i <= Math.min(route.length, call.length); i++) {
    const [ours, theirs] = [route[route.length - i]!, call[call.length - i]!]
    if (ours === VALUE) continue
    if (ours !== theirs) return null
    words++
  }
  return words
}

/** Whether a call is of something below `route`, whatever a gateway puts before it. */
const isBelow = ({ parts: route, open }: Address, call: readonly string[]): boolean =>
  literals(route) > 0 && call.some((_, from) => from + route.length <= call.length && route.every((part, i) => part === VALUE || part === call[from + i] || (open && i === route.length - 1 && call[from + i]!.startsWith(part))))

/**
 * The services that a list of addresses is about, by the names of it that are in each. A common address (`/health`, `/credentials`)
 * is in many of them: it counts for the one that has the most names of the list, so that the log of one service, or of the gateway in
 * front, does not seem to be about every other that has such an address as well.
 */
function servicesOf(names: readonly ReadonlySet<string>[]): Set<string> {
  const count = new Map<string, number>()
  for (const services of names) for (const service of services) count.set(service, (count.get(service) ?? 0) + 1)
  const known = new Set<string>()
  for (const services of names) {
    const [most, next] = [...services].sort((a, b) => count.get(b)! - count.get(a)!)
    if (most !== undefined && (next === undefined || count.get(most)! > count.get(next)!)) known.add(most)
  }
  return known
}

function ofRoutes(things: readonly Thing[], entries: readonly UsageEntry[]): Said {
  const routes = things.map((thing) => (thing.sort === 'route' ? readAddress(thing.name) : null))
  const byLast = new Map<string, number[]>()
  const wide: number[] = []
  routes.forEach((route, i) => {
    if (route?.below) wide.push(i)
    else if (route) push(byLast, route.parts.at(-1) ?? '', i)
  })
  const calls = things.map(() => NOTHING_SAID)
  let matched = 0
  let matchedWide = false
  const serviceAt = (at: number) => things[at]!.service ?? null
  /** `ANY /shop/**` passes on what is another service's; `GET /files/{path:.+}` is a service's own. */
  const isGateway = (at: number) => routes[at]!.below && routes[at]!.method === null
  const servicesOfNames: Array<Set<string>> = []
  for (const entry of entries) {
    const call = readAddress(entry.name)
    const last = call.parts.at(-1) ?? ''
    const whole: Array<{ at: number; words: number }> = []
    const meant: number[] = []
    for (const at of new Set([...(byLast.get(last) ?? []), ...(call.parts.length > 0 ? (byLast.get(VALUE) ?? []) : [])])) {
      const route = routes[at]!
      const words = sameMethod(route, call) ? wordsShared(route.parts, call.parts) : null
      if (words === null) continue
      if (route.parts.length === call.parts.length) whole.push({ at, words })
      // where only the ends are the same, they have a word in common
      else if (words > 0) meant.push(at)
    }
    // `/orders/new` is no call of `/orders/:id` where there is a route for it
    const most = Math.max(...whole.map((of) => of.words))
    meant.push(...whole.filter((of) => of.words === most).map((of) => of.at))
    // `/shop/orders/list` is one of `/shop/**` too: the gateway has the one, the service behind it the other
    for (const at of wide) {
      if (!sameMethod(routes[at]!, call) || !isBelow(routes[at]!, call.parts)) continue
      meant.push(at)
      matchedWide = true
    }
    const services = new Set(meant.filter((at) => !isGateway(at)).map(serviceAt).filter((service) => service !== null))
    if (services.size > 0) servicesOfNames.push(services)
    for (const at of meant) calls[at] = add(Math.max(calls[at]!, 0), entry.calls)
    if (meant.length > 0) matched++
  }
  // Of a route without a word of its own (`/`, `/:id`), nobody knows where it hangs. And a list that has no call of any `/shop/**`
  // was written behind the gateway, where the `/shop` is gone: it says nothing of the others
  const known = servicesOf(servicesOfNames)
  const isKnown = (at: number) => serviceAt(at) === null || isGateway(at) || known.has(serviceAt(at)!)
  const isMissing = (at: number) => matched > 0 && literals(routes[at]!.parts) > 0 && (matchedWide || !routes[at]!.below)
  const all = new Set(routes.flatMap((route, at) => (route && !isGateway(at) && serviceAt(at) !== null ? [serviceAt(at)!] : [])))
  return {
    calls: calls.map((said, i) => (said > 0 || !routes[i] ? said : isKnown(i) && (said === 0 || isMissing(i)) ? 0 : NOTHING_SAID)),
    matched,
    ...(matched > 0 && all.size > 1 && { services: { known: [...known].sort(), others: all.size - known.size } }),
  }
}

// ── coverage ─────────────────────────────────────────────────────────────────

const lastWord = (name: string) => name.split(/::|[.#\\/$]/).at(-1)!
/** How many folders and the name two paths have in common, from their ends. */
function commonEnd(a: readonly string[], b: readonly string[]): number {
  let n = 0
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

interface CoveredFile {
  path: string[]
  entries: number[]
}
/** The files of the list that can be this one, and whether it is sure enough to say that something in it never ran. */
function filesFor(file: string, byBase: ReadonlyMap<string, readonly CoveredFile[]>): Array<CoveredFile & { sure: boolean }> {
  const path = file.toLowerCase().split('/')
  const all = (byBase.get(path.at(-1)!) ?? []).map((of) => ({ of, common: commonEnd(path, of.path) }))
  // `sim/provider/api.go` is not `aka/provider/api.go` when the list has that one too
  const best = Math.max(0, ...all.map(({ common }) => common))
  return all.flatMap(({ of, common }) => {
    if (common < best && common < of.path.length) return []
    const isInside = common === Math.min(path.length, of.path.length)
    if (!isInside && common < 2) return []
    return [{ ...of, sure: common === path.length || (isInside && common >= 2) || common >= 3 }]
  })
}

function ofCoverage(things: readonly Thing[], entries: readonly UsageEntry[]): Said {
  const files = new Map<string, CoveredFile>()
  entries.forEach((entry, i) => {
    const file = (entry.file ?? '').toLowerCase()
    let of = files.get(file)
    if (!of) files.set(file, (of = { path: file.split('/'), entries: [] }))
    of.entries.push(i)
  })
  const byBase = new Map<string, CoveredFile[]>()
  for (const file of files.values()) {
    const base = file.path.at(-1)!
    byBase.set(base, [...(byBase.get(base) ?? []), file])
  }
  const matched = new Set<number>()
  const calls = things.map((thing) => {
    const { name, file } = thing.runs ?? thing
    let said = NOTHING_SAID
    for (const of of filesFor(file, byBase)) {
      const own = of.entries.filter((i) => entries[i]!.name !== '' && lastWord(entries[i]!.name) === lastWord(name))
      const whole = of.entries.filter((i) => entries[i]!.name === '')
      const ran = own.reduce((sum, i) => add(sum, entries[i]!.calls), 0)
      const fileRan = whole.reduce((sum, i) => add(sum, entries[i]!.calls), 0)
      const isFile = thing.what === 'file'
      for (const i of [...own, ...(own.length === 0 ? whole : [])]) matched.add(i)
      if (ran > 0 || (isFile && fileRan > 0)) said = add(Math.max(said, 0), Math.max(ran, isFile ? fileRan : 0))
      // a file that was read says nothing of a function that the list does not name
      else if (of.sure && (own.length > 0 || (whole.length > 0 && fileRan === 0))) said = Math.max(said, 0)
    }
    return said
  })
  return { calls, matched: matched.size }
}

export function saidOf(things: readonly Thing[], kind: UsageListKind, entries: readonly UsageEntry[]): Said {
  if (kind === 'routes') return ofRoutes(things, entries)
  return kind === 'coverage' ? ofCoverage(things, entries) : ofNames(things, entries, kind)
}
