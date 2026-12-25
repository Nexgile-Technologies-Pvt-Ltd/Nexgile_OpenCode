/**
 * Policies in Cedar, statement by statement. A `permit` that fits more is riskier, and a `forbid` that fits more is safer. What a
 * statement fits is read from its head and from its conditions as they are written: two conditions with other words are `unclear`.
 */
import { statements } from '../merge/text-files.ts'
import { note, thing, type At, type Sink } from './compare.ts'
import type { Risk } from './types.ts'
import { equal, pairBy } from './values.ts'

interface Statement {
  text: string
  /** Its `@id`. */
  id?: string
  effect: 'permit' | 'forbid'
  /** Annotations in the order of the file: `@id("a")`. */
  notes: string[]
  /** principal, action and resource, as tokens. */
  head: string[][]
  /** Everything that has to be true, one text for each. */
  conditions: string[]
}

const TOKENS = /"(?:[^"\\]|\\.)*"|\/\/[^\n]*|::|==|!=|<=|>=|&&|\|\||\?[a-z]+|[A-Za-z_][A-Za-z0-9_]*|[0-9]+|\S/g
const OPENS = new Set(['(', '[', '{'])
const CLOSES = new Set([')', ']', '}'])
const tokensOf = (text: string): string[] => (text.match(TOKENS) ?? []).filter((token) => !token.startsWith('//'))

/** The tokens between the bracket at `from` and the one that closes it. Null when none does. */
function between(tokens: readonly string[], from: number): { inner: string[]; next: number } | null {
  let depth = 0
  for (let i = from; i < tokens.length; i++) {
    if (OPENS.has(tokens[i]!)) depth++
    else if (CLOSES.has(tokens[i]!) && --depth === 0) return { inner: tokens.slice(from + 1, i), next: i + 1 }
  }
  return null
}
/** The parts between separators that stand in no bracket. */
function split(tokens: readonly string[], separator: string): string[][] {
  const parts: string[][] = [[]]
  let depth = 0
  for (const token of tokens) {
    if (OPENS.has(token)) depth++
    if (CLOSES.has(token)) depth--
    if (token === separator && depth === 0) parts.push([])
    else parts.at(-1)!.push(token)
  }
  return parts
}

const idOf = (text: string): { id?: string } => {
  const id = /@id\(\s*"((?:[^"\\]|\\.)*)"\s*\)/.exec(text)?.[1]
  return id === undefined ? {} : { id }
}
/** The head in one line, for a statement without an `@id`: `permit principal == Agent::"reader", action, resource`. */
const titleOf = ({ effect, head }: Statement): string => `${effect} ${head.map((part) => part.join(' ').replaceAll(' :: ', '::').replaceAll('[ ', '[').replaceAll(' ]', ']').replaceAll(' ,', ',')).join(', ')}`

function read(text: string): Statement | null {
  const tokens = tokensOf(text)
  const notes: string[] = []
  let at = 0
  while (tokens[at] === '@') {
    const value = tokens[at + 2] === '(' ? between(tokens, at + 2) : null
    notes.push([tokens[at + 1], ...(value?.inner ?? [])].join(' '))
    at = value?.next ?? at + 2
  }
  const effect = tokens[at]
  if (effect !== 'permit' && effect !== 'forbid') return null
  const scope = tokens[at + 1] === '(' ? between(tokens, at + 1) : null
  if (!scope) return null
  const head = split(scope.inner, ',')
  if (head.length === 4 && head[3]!.length === 0) head.pop()
  if (head.length !== 3) return null
  at = scope.next
  const conditions: string[] = []
  while (tokens[at] === 'when' || tokens[at] === 'unless') {
    const clause = tokens[at + 1] === '{' ? between(tokens, at + 1) : null
    if (!clause) return null
    // `when { a && b }` is `when { a } when { b }`, and `unless { a || b }` is `unless { a } unless { b }`
    for (const part of split(clause.inner, tokens[at] === 'when' ? '&&' : '||')) conditions.push(`${tokens[at]} ${part.join(' ')}`)
    at = clause.next
  }
  return tokens[at] === ';' && at === tokens.length - 1 ? { text: text.trim(), ...idOf(text), effect, notes, head, conditions } : null
}

/** Every statement of a policy file; null when one of them cannot be read. Comments behind the last one are left out. */
function readAll(text: string): Statement[] | null {
  const all = statements(text).filter((piece) => tokensOf(piece).length > 0).map(read)
  return all.every((one) => one !== null) ? all : null
}

/** One part of the head: `principal`, `principal == Agent::"a"`, `action in [Action::"a", Action::"b"]`. */
function headPart(tokens: readonly string[]): { op: string; names: string[] } {
  const [, op = '', ...rest] = tokens
  const list = rest[0] === '[' ? split(rest.slice(1, -1), ',').filter((part) => part.length > 0) : [rest]
  return { op, names: list.map((name) => name.join(' ')) }
}

/** True when everything that fits `a` surely fits `b`. */
function within(a: Statement, b: Statement): boolean {
  const head = a.head.every((tokens, index) => {
    const [x, y] = [headPart(tokens), headPart(b.head[index]!)]
    if (y.op === '') return true
    if (x.op !== y.op && !(x.op === '==' && y.op === 'in')) return false
    return x.names.every((name) => y.names.includes(name))
  })
  return head && b.conditions.every((condition) => a.conditions.includes(condition))
}

const permits: Record<Statement['effect'], Risk> = { permit: 'riskier', forbid: 'safer' }
const turned = (risk: Risk): Risk => (risk === 'riskier' ? 'safer' : risk === 'safer' ? 'riskier' : risk)

function riskOf(before: Statement, after: Statement): Risk {
  if (before.effect !== after.effect) return permits[after.effect]
  const [grown, shrunk] = [within(before, after), within(after, before)]
  if (grown && shrunk) return 'neutral'
  return grown ? permits[after.effect] : shrunk ? turned(permits[after.effect]) : 'unclear'
}

export function comparePolicies(out: Sink, at: At, before: string, after: string): void {
  if (before === after) return
  const [was, is] = [readAll(before), readAll(after)]
  if (!was || !is) {
    if (!equal(tokensOf(before), tokensOf(after))) note(out, at, 'policy', 'changed', 'unclear', before, after)
    return
  }
  const says = ({ effect, notes, head, conditions }: Statement) => JSON.stringify([effect, notes, head, conditions])
  let left = pairBy(was, is, says)
  const inside = (statement: Statement): At => ({ ...at, inside: [...at.inside, thing('statement', statement.id, titleOf(statement))] })
  // by what names it, then by what it says without its name, then by the most that is the same. Two other ids are two statements
  const ways: ((statement: Statement) => unknown[])[] = [
    ({ id, effect, head }) => [id ?? '', ...(id === undefined ? [effect, head] : [])],
    ({ effect, head, conditions }) => ['', effect, head, conditions],
    ({ id, effect, head }) => [id ?? '', effect, head[0], head[1]],
    ({ id, effect, head }) => [id ?? '', effect, head[1]],
    ({ id, effect, head }) => [id ?? '', effect, head[0]],
    ({ id, head }) => [id ?? '', head],
  ]
  for (const way of ways) {
    left = pairBy(left.removed, left.added, (statement) => JSON.stringify(way(statement)))
    for (const [b, a] of left.pairs) note(out, inside(a), 'policy.statement', 'changed', riskOf(b, a), b.text, a.text)
  }
  for (const statement of left.removed) note(out, inside(statement), 'policy.statement', 'removed', turned(permits[statement.effect]), statement.text, undefined)
  for (const statement of left.added) note(out, inside(statement), 'policy.statement', 'added', permits[statement.effect], undefined, statement.text)
}

/** What a whole new policy file gives. */
export function riskOfPolicy(text: string): Risk {
  const all = readAll(text)
  if (!all) return 'unclear'
  const effects = new Set(all.map(({ effect }) => effect))
  return effects.size === 0 ? 'neutral' : effects.size === 2 ? 'unclear' : permits[all[0]!.effect]
}
