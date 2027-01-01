/**
 * CTL-6: how sets of rules join (docs/cloud/rule-sets.md, "When several meet"): for each single rule the strictest counts, so what comes out allows nothing
 * that one of them does not. The platform joins them for its own decisions and for **What holds here?**, a workspace's runner for each chat and thread, and
 * the page for what it shows: all three with this one function.
 *
 * A rule that nobody says is not there. Browser-safe and pure.
 */
import type { RuleApproval, RuleKind, SetRules } from '@nexgile/platform-client'
import { type PermissionMode, PERMISSION_MODE_ORDER } from '../agent/mode-types.ts'
import { BOTH, globToRegExp, matchesGlob } from '../managed-settings/match.ts'

export type SharingReach = NonNullable<SetRules['sharing']>
export type MachineSize = NonNullable<SetRules['size']>

/** The orders, from strict to loose. */
export const SHARING_ORDER: readonly SharingReach[] = ['nobody', 'workspace', 'people', 'org', 'public']
export const SIZE_ORDER: readonly MachineSize[] = ['small', 'medium', 'large', 'gpu']
export const APPROVAL_ORDER: readonly RuleApproval[] = ['commands', 'push', 'pull_request', 'sources', 'web']

/** Rules as they are held: words for models have become names, and packages have become hosts. */
export interface HeldRules {
  models?: string[]
  mode?: PermissionMode
  approvals?: RuleApproval[]
  /** Only these hosts, beside those that the work cannot do without. */
  network?: string[]
  sources?: string[]
  skills?: string[]
  /** Only these plugins (CTL-14). */
  plugins?: string[]
  /** Plugins of the organisation's list that are always there, beside those for everybody. */
  givenPlugins?: string[]
  secrets?: string[]
  threadsAtOnce?: number
  threadsADay?: number
  mergeWhenReady?: false
  sharing?: SharingReach
  size?: MachineSize
}

const isLiteral = (pattern: string) => !/[*?]/.test(pattern) && !pattern.includes(BOTH) && !FIELD.test(pattern)
/** An entry of the list of sources that names one field of a server is no plain text. */
const FIELD = /^(name|url|command):/i
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
/** What a pattern begins and ends with before its first and after its last sign for "anything". */
const ends = (pattern: string) => ({ start: pattern.slice(0, pattern.search(/[*?]/)).toLowerCase(), end: pattern.slice(Math.max(pattern.lastIndexOf('*'), pattern.lastIndexOf('?')) + 1).toLowerCase() })

/** `claude-*` beside `claude-small-*`: the second says it all. Only for one star at the end, where that is plain to see. */
const covers = (wide: string, narrow: string): boolean => /^[^*?\n]*\*$/.test(wide) && ![wide, narrow].some((one) => one.includes(BOTH) || FIELD.test(one)) && ends(narrow).start.startsWith(wide.slice(0, -1).toLowerCase())

/** What both patterns match, as one entry, or null when nothing can be. */
function both(a: string, b: string): string | null {
  if (same(a, b) || b === '*') return a
  if (a === '*') return b
  if (isLiteral(a)) return isLiteral(b) ? null : matchesOrMay(b, a)
  if (isLiteral(b)) return matchesOrMay(a, b)
  if (covers(a, b)) return b
  if (covers(b, a)) return a
  const parts = [...a.split(BOTH), ...b.split(BOTH)]
  const plain = parts.filter((part) => !FIELD.test(part)).map(ends)
  for (const x of plain) for (const y of plain) if (!(x.start.startsWith(y.start) || y.start.startsWith(x.start)) || !(x.end.endsWith(y.end) || y.end.endsWith(x.end))) return null
  return [...new Set(parts)].join(BOTH)
}
/** A plain name beside a pattern: the name where the pattern matches it. A pattern for one field of a server (`url:…`) can match a server of this name, so both stay. */
const matchesOrMay = (pattern: string, name: string): string | null => {
  if (pattern.split(BOTH).some((part) => FIELD.test(part))) return `${pattern}${BOTH}${name}`
  return matchesGlob(pattern, name) ? name : null
}

/** The entries that both lists allow. An empty list allows nothing. */
export function bothLists(a: readonly string[], b: readonly string[]): string[] {
  const out = new Map<string, string>()
  for (const x of a) {
    for (const y of b) {
      const entry = both(x, y)
      if (entry !== null) out.set(entry.toLowerCase(), entry)
    }
  }
  // An entry that a wider one covers says nothing more
  const kept = [...out.values()]
  return kept.filter((entry) => !isLiteral(entry) || !kept.some((other) => other !== entry && !isLiteral(other) && !other.includes(BOTH) && !FIELD.test(other) && globToRegExp(other).test(entry))).sort()
}

const hostOf = (entry: string) => {
  const [, name = entry, port = ''] = /^(.*?)(:\d+)?$/.exec(entry.toLowerCase()) ?? []
  return { name, port }
}
/** Whether everything that `b` lets through goes through `a` too. */
const coversHost = (a: string, b: string): boolean => {
  const [x, y] = [hostOf(a), hostOf(b)]
  if (x.port !== y.port) return false
  return x.name === y.name || (x.name.startsWith('*.') && (y.name === x.name.slice(2) || y.name.endsWith(x.name.slice(1))))
}
/** The hosts that both lists let through: of two that overlap one always holds the other. */
export function bothHosts(a: readonly string[], b: readonly string[]): string[] {
  const out = new Set<string>()
  for (const x of a) for (const y of b) if (coversHost(x, y)) out.add(y.toLowerCase())
    else if (coversHost(y, x)) out.add(x.toLowerCase())
  return [...out].sort()
}

const first = <T>(order: readonly T[]) => (a: T, b: T): T => (order.indexOf(a) <= order.indexOf(b) ? a : b)

type Joins = { [K in RuleKind]-?: (a: NonNullable<HeldRules[K]>, b: NonNullable<HeldRules[K]>) => NonNullable<HeldRules[K]> }
/** How two of one kind join. The compiler asks for a new kind here. */
const JOINS: Joins = {
  models: bothLists,
  mode: first(PERMISSION_MODE_ORDER),
  approvals: (a, b) => APPROVAL_ORDER.filter((one) => a.includes(one) || b.includes(one)),
  network: bothHosts,
  sources: bothLists,
  skills: bothLists,
  plugins: bothLists,
  // More that is there asks for more: a plugin that one set gives is there, and whether it may be, `plugins` says
  givenPlugins: (a, b) => [...new Set([...a, ...b])].sort(),
  secrets: bothLists,
  threadsAtOnce: Math.min,
  threadsADay: Math.min,
  mergeWhenReady: () => false,
  sharing: first(SHARING_ORDER),
  size: first(SIZE_ORDER),
}
export const HELD_KINDS = Object.keys(JOINS) as RuleKind[]

function joinOf<K extends RuleKind>(kind: K, values: ReadonlyArray<NonNullable<HeldRules[K]>>): NonNullable<HeldRules[K]> | undefined {
  type Value = NonNullable<HeldRules[K]>
  const join = JOINS[kind] as unknown as (a: Value, b: Value) => Value
  return values.length === 0 ? undefined : values.slice(1).reduce<Value>((a, b) => join(a, b), values[0]!)
}

/** All of these together: for each kind the strictest. */
export function joinRules(all: readonly HeldRules[]): HeldRules {
  const out: HeldRules = {}
  for (const kind of HELD_KINDS) {
    const values = all.flatMap((rules) => (rules[kind] === undefined ? [] : [rules[kind]]))
    const value = joinOf(kind, values as never)
    if (value !== undefined) (out as Record<RuleKind, unknown>)[kind] = value
  }
  return out
}

const written = (value: unknown) => JSON.stringify(Array.isArray(value) ? [...value].sort() : value)

/**
 * Which of them make a rule what it is, by their place in the list: those without which it would be looser. Where none of them alone does it, those that say
 * exactly what holds; and where there is none either, all that say something.
 */
export function whoSaysSo(kind: RuleKind, all: readonly HeldRules[]): number[] {
  const says = all.flatMap((rules, at) => (rules[kind] === undefined ? [] : [{ at, value: rules[kind] }]))
  if (says.length < 2) return says.map(({ at }) => at)
  const value = written(joinOf(kind, says.map((one) => one.value) as never))
  const needed = says.filter(({ at }) => written(joinOf(kind, says.filter((one) => one.at !== at).map((one) => one.value) as never)) !== value)
  const exact = says.filter((one) => written(one.value) === value)
  return (needed.length > 0 ? needed : exact.length > 0 ? exact : says).map(({ at }) => at)
}

/** The rules of a set as they are held. `modelsOf`: the names of the models behind the words of the organisation. `packages`: the hosts of the package registries. */
export function heldRules(rules: SetRules, about: { modelsOf: (words: ReadonlyArray<NonNullable<SetRules['models']>['words'][number]>) => readonly string[]; packages: readonly string[] }): HeldRules {
  const { models, network, ...rest } = rules
  return {
    ...rest,
    ...(models && { models: [...new Set([...about.modelsOf(models.words), ...models.names])] }),
    ...(network && { network: [...new Set([...(network.packages ? about.packages : []), ...network.hosts])] }),
  }
}
