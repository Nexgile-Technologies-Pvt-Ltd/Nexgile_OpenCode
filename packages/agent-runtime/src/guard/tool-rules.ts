/**
 * A call of a tool, looked at by its values (GRD-6): a limit of a number, a value that may not be there, an address where nothing may go. The values are the
 * true ones, never signs. What nobody can read, such as an amount that is no number, is held as well: a rule that somebody could go around with a strange way to
 * write is none.
 */
import { factsIn } from '@nexgile/agent-spec/claims'
import type { Json } from '../contracts/index.ts'
import { isNamed, placeOfName, plainHost } from '../http/addresses.ts'
import { TOOL_RULE_THEN, type ToolRule, type ToolRuleThen } from './policy.ts'

export interface ToolCall {
  name: string
  values: Json
}

export type ToolCondition = 'any' | 'more_than' | 'less_than' | 'is' | 'is_not' | 'to' | 'not_to'

export interface HeldByRule {
  /** Its place in the list of the policy, from 0 on. */
  rule: number
  then: ToolRuleThen
  why: ToolCondition
  /** Where the first value stands that it holds, as a JSON Pointer into the values: `/to/iban`. Empty: the whole call. */
  path: string
  /** What the rule compares with, for the words about it: `1000`. Null: a list, or nothing. */
  limit: string | null
  /** The value cannot be read as what the rule compares, so it counts as held. */
  unreadable?: true
  reason: string | null
}

const DEPTH = 40
const MOST_LEAVES = 20_000

type Leaf = string | number | boolean | null
interface Found {
  path: string
  leaf: Leaf
}

const pointer = (path: string, part: string | number): string => `${path}/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`

/** Every value under a place, one by one. What lies too deep or is too much to look at says so, and is held. */
function* leavesOf(value: Json, path: string, depth = 0): Generator<Found | { path: string; tooDeep: true }> {
  if (value === null || typeof value !== 'object') return void (yield { path, leaf: value })
  if (depth >= DEPTH) return void (yield { path, tooDeep: true })
  for (const [key, one] of Array.isArray(value) ? value.entries() : Object.entries(value)) yield* leavesOf(one as Json, pointer(path, key), depth + 1)
}

/** The places that a name such as `items.price` means. In a list it is each entry. A field whose own name holds the dots counts too. */
function placesOf(value: Json, name: string, path = '', depth = 0): Array<{ path: string; value: Json }> {
  if (name === '') return [{ path, value }]
  if (value === null || typeof value !== 'object' || depth >= DEPTH) return []
  if (Array.isArray(value)) {
    const index = /^(\d{1,9})(?:\.|$)/.exec(name)
    if (index && value[Number(index[1])] !== undefined) return placesOf(value[Number(index[1])]!, name.slice(index[0].length), pointer(path, index[1]!), depth + 1)
    return value.flatMap((one, i) => placesOf(one, name, pointer(path, i), depth + 1))
  }
  return Object.entries(value).flatMap(([key, one]) => {
    if (key === name) return [{ path: pointer(path, key), value: one }]
    return key !== '' && name.startsWith(`${key}.`) ? placesOf(one, name.slice(key.length + 1), pointer(path, key), depth + 1) : []
  })
}

/** Whole numbers and those with a point, exactly. */
function compare(a: string, b: string): number {
  const read = (text: string) => {
    const [whole = '0', part = ''] = text.replace('-', '').split('.')
    return { sign: text.startsWith('-') ? -1n : 1n, whole, part }
  }
  const [left, right] = [read(a), read(b)]
  const places = Math.max(left.part.length, right.part.length)
  const scaled = ({ sign, whole, part }: typeof left) => sign * BigInt(whole + part.padEnd(places, '0'))
  const [one, other] = [scaled(left), scaled(right)]
  return one < other ? -1 : one > other ? 1 : 0
}

const PLAIN = /^-?\d+(?:\.\d+)?$/
/** `1e21` and `1e-7` as people write them. */
function plainNumber(value: number): string | null {
  if (!Number.isFinite(value)) return null
  const text = String(value)
  if (PLAIN.test(text)) return text
  return Math.abs(value) >= 1 ? BigInt(value).toString() : value.toFixed(30).replace(/0+$/, '').replace(/\.$/, '')
}

/** Without the signs that nobody sees: some programs leave them out of a value, and others end the number there. */
const seen = (text: string): string => text.replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '')

/** What a value can mean as a number. "1,500" is a thousand and a half to some and 1.5 to others, and both count. Empty: it is no number. */
function numbersOf(leaf: Leaf): string[] {
  if (typeof leaf === 'number') return [plainNumber(leaf)].filter((one) => one !== null)
  if (typeof leaf !== 'string') return []
  return [...new Set([leaf, seen(leaf)])].flatMap(numbersIn)
}
function numbersIn(written: string): string[] {
  const text = written.normalize('NFKC').trim()
  if (PLAIN.test(text)) return [text]
  const isBelow = /^[^\p{L}\p{N}]*[-−–]\s*(?:\p{Sc}|[A-Z]{3})?\s*\d/u.test(text)
  const readings = factsIn(text, { hasNames: false }).flatMap(({ kind, readings: all }) => (kind === 'number' ? all.filter((one) => PLAIN.test(one)) : []))
  if (readings.length > 0) return isBelow ? readings.map((one) => (one.startsWith('-') ? one : `-${one}`)) : readings
  // the ways to write a number that only programs know: `1e5`, `0x12C0`
  const known = text === '' ? null : plainNumber(Number(text.replaceAll('_', '')))
  return known === null ? [] : [known]
}

const plain = (text: string): string => text.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLowerCase()
/** Without what people put between the groups of a number or a code, and without what nobody sees. */
const tight = (text: string): string => plain(seen(text)).replace(/[\s.\-_/]/gu, '')

/** `unreadable`: nobody can say where it leads, or two programs would read it in two ways. */
type Host = { host: string } | { unreadable: true }

/** Programs take `https:evil.example` and `https:/evil.example` for the same as with two slashes. */
const WEB = /(?:(?:\b[a-z][a-z0-9+.-]{0,20}:)?[\\/]{2}|\b(?:https?|wss?|ftp):[\\/]?(?=[^\s\\/]))[^\s"'<>`|]+/giu
const MAIL = /[^\s"'<>`|,;:()[\]]+@[^\s"'<>`|,;()]+/gu

function hostOfWeb(address: string): Host {
  // behind an address in a sentence stands what belongs to the sentence
  const authority = (/^(?:(?:https?|wss?|ftp):[\\/]*|(?:[a-z][a-z0-9+.-]*:)?[\\/]{2,})([^/?#]*)/iu.exec(address)?.[1] ?? '').replace(/[.,;:!?)}*_…]+$/u, '')
  // programs do not agree who the server is in `//good.example\@bad.example` and in `//a@b@c`
  if (authority.includes('\\') || authority.split('@').length > 2 || /[\p{Cc}\p{Cf}]/u.test(address)) return { unreadable: true }
  try {
    return { host: plainHost(authority.split('@').at(-1)!.replace(/:\d*$/, '')) }
  } catch {
    return { unreadable: true }
  }
}

const OF_WEB = /^(?:https?|wss?|ftp):/iu
/** Programs leave a tab and a new line out of an address. Where that leads to another server than the one that can be read here, nobody can say where it goes. A list of addresses is none. */
function isBroken(text: string, read: readonly Host[]): boolean {
  const [first = '', ...more] = text.split(/[\t\n\r]+/)
  const whole = [first, ...more].join('')
  if (more.length === 0 || !OF_WEB.test(whole) || !URL.canParse(whole) || more.some((one) => OF_WEB.test(one))) return false
  const { hostname } = new URL(whole)
  return !read.some((one) => 'host' in one && one.host === plainHost(hostname))
}

function hostOfName(text: string): Host | null {
  // `example.com`, `example.com:8080/path`, `10.0.0.1`, `[::1]`
  const name = /^(\[[0-9a-f:.]+\]|[^\s/:@?#\\]+)(?::\d{1,5})?(?:[/?#].*)?$/iu.exec(text)?.[1]
  if (name === undefined) return null
  try {
    return { host: plainHost(name) }
  } catch {
    return { unreadable: true }
  }
}

/** `evil.example/x`: programs take it for an address without anything before it. `report.pdf` and `docs/report.pdf` are none. */
const LIKE_A_HOST = /^(?:\[[0-9a-f:.]+\]|\d{1,3}(?:\.\d{1,3}){3}|localhost|(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}(?=[:/?#]))(?:$|[:/?#])/iu
/** Also `evil.example` alone. */
const NAME = /^(?:[\p{L}\p{N}_-]+\.)+\p{L}{2,}\.?$/u

/**
 * Where a value leads. `is`: the rule names this value as an address, so a name of a server alone counts too, and what is none is unreadable.
 * `may_be`: any value of the call, for a rule that forbids some servers. `no`: for one that allows only some.
 */
function hostsOf(leaf: Leaf, address: 'is' | 'may_be' | 'no'): Host[] {
  if (typeof leaf !== 'string') return address === 'is' && leaf !== null ? [{ unreadable: true }] : []
  const text = leaf.trim()
  if (text === '') return []
  const web = (text.match(WEB) ?? []).map(hostOfWeb)
  if (isBroken(text, web)) return [{ unreadable: true }]
  const rest = text.replace(WEB, ' ')
  const mail = (rest.match(MAIL) ?? []).map((one): Host => {
    try {
      return { host: plainHost(one.slice(one.lastIndexOf('@') + 1).replace(/[.!?]+$/, '')) }
    } catch {
      return { unreadable: true }
    }
  })
  const all = [...web, ...mail]
  if (all.length > 0) return all
  // `evil.example` with a sign in it that nobody sees: one program goes there, and another one nowhere
  if (seen(text) !== text) return hostsOf(seen(text), address).map(() => ({ unreadable: true }))
  if (address !== 'is' && !LIKE_A_HOST.test(text) && !(address === 'may_be' && NAME.test(text))) return []
  const one = hostOfName(text)
  return one !== null && (address === 'is' || 'host' in one) ? [one] : address === 'is' ? [{ unreadable: true }] : []
}

const isIn = (list: readonly string[], host: string): boolean => {
  const names = list.filter((one) => one !== 'inside').map(seen).map((one) => (/^\*?\./.test(one) ? one : nameOf(one)))
  if (isNamed(names, { hostname: host, host })) return true
  const place = list.includes('inside') ? placeOfName(host) : null
  return place === 'inside' || place === 'never'
}
/** `Bücher.example` as a browser asks for it. */
const nameOf = (one: string): string => {
  try {
    return plainHost(one)
  } catch {
    return one
  }
}

interface Hold {
  path: string
  unreadable?: true
}

/** The first place that a rule holds. Null: it holds nothing. */
function heldPlace(rule: ToolRule, values: Json): Hold | null {
  if (rule.value === undefined && rule.to === undefined && rule.notTo === undefined) return { path: '' }
  const places = rule.value === undefined ? [{ path: '', value: values }] : placesOf(values, rule.value)
  for (const { path, value } of places) {
    const isOne = value === null || typeof value !== 'object'
    let read = 0
    let count = 0
    for (const found of leavesOf(value, path)) {
      count++
      if ('tooDeep' in found || count > MOST_LEAVES) return { path: found.path, unreadable: true }
      const { leaf, path: at } = found
      if (rule.to || rule.notTo) {
        for (const host of hostsOf(leaf, rule.value !== undefined ? 'is' : rule.to ? 'may_be' : 'no')) {
          if ('unreadable' in host) return { path: at, unreadable: true }
          if (rule.to ? isIn(rule.to, host.host) : !isIn(rule.notTo!, host.host)) return { path: at }
        }
        continue
      }
      // nothing was given, so there is nothing to compare
      if (leaf === null || leaf === '') continue
      if (rule.is || rule.isNot) {
        const text = String(leaf)
        if (rule.is?.some((one) => tight(one) === tight(text) && (tight(one) !== '' || plain(one) === plain(text)))) return { path: at }
        if (rule.isNot && !rule.isNot.some((one) => plain(one) === plain(text) || plain(seen(one)) === plain(text))) return { path: at }
        continue
      }
      const numbers = numbersOf(leaf)
      if (numbers.length > 0) read++
      else if (isOne) return { path: at, unreadable: true }
      if (rule.moreThan !== undefined && numbers.some((one) => compare(one, rule.moreThan!) > 0)) return { path: at }
      if (rule.lessThan !== undefined && numbers.some((one) => compare(one, rule.lessThan!) < 0)) return { path: at }
    }
    // `{ "value": "a lot", "currency": "EUR" }`: somewhere in it a number had to be
    if (!isOne && count > 0 && read === 0 && (rule.moreThan !== undefined || rule.lessThan !== undefined)) return { path, unreadable: true }
  }
  return null
}

const isFor = (rule: ToolRule, name: string): boolean => (rule.tool.endsWith('*') ? name.toLowerCase().startsWith(rule.tool.slice(0, -1).toLowerCase()) : name.toLowerCase() === rule.tool.toLowerCase())
const whyOf = (rule: ToolRule): ToolCondition =>
  rule.moreThan !== undefined ? 'more_than' : rule.lessThan !== undefined ? 'less_than' : rule.is ? 'is' : rule.isNot ? 'is_not' : rule.to ? 'to' : rule.notTo ? 'not_to' : 'any'

/** What the rules hold in a call, the strictest first. */
export function heldByRules({ name, values }: ToolCall, rules: readonly ToolRule[]): HeldByRule[] {
  const held = rules.flatMap((rule, at): HeldByRule[] => {
    const place = isFor(rule, name.trim()) ? heldPlace(rule, values) : null
    return place === null ? [] : [{ rule: at, then: rule.then, why: whyOf(rule), limit: rule.moreThan ?? rule.lessThan ?? null, reason: rule.reason ?? null, ...place }]
  })
  return held.sort((a, b) => TOOL_RULE_THEN.indexOf(b.then) - TOOL_RULE_THEN.indexOf(a.then))
}
