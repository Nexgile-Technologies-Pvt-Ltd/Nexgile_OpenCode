/**
 * RPL-8: what the agent reads of a merge of products, and what it may say of a row. It gets a few rows at a time: those that
 * several products have, with the rules of each, to say in at most three sentences how they differ; and those that only one
 * product has, with the features of the others that read most like it, to say which of them is the same. Every sentence
 * rests on rules that are in the row now. Pure.
 */
import { PRODUCT_MERGE_LIMITS, type MergeSide } from '@nexgile/platform-client'
import { sentencePieces } from '@nexgile/spec-model/quote-pieces'
import { mostAlike } from '../parity/alike.ts'
import type { RuleText } from './store.ts'

export const MERGE_PAGE = {
  rows: 5,
  /** Features of other products shown beside one that stands alone. */
  alike: 3,
  rulesPerFeature: 30,
  ruleChars: 400,
  /** About how much one page says; it always has a row. */
  chars: 20_000,
} as const

export type ComparedRule = Pick<RuleText, 'id' | 'ref' | 'text' | 'code'>
export interface ComparedFeature {
  side: MergeSide
  title: string
  rules: readonly ComparedRule[]
}
export interface ComparedRow {
  id: string
  name: string
  /** Nobody chose, and nothing was said of it: neither a difference nor a proposal that waits or was refused. */
  toLookAt: boolean
  /** Its feature is not made, so that it can still become one with another row. */
  open: boolean
  features: readonly ComparedFeature[]
}
export interface ShownRule {
  rule: string
  ref: string | null
  text: string
  code: string | null
}
export interface ShownFeature {
  side: MergeSide
  title: string
  rules: ShownRule[]
  /** Rules past the listed ones. */
  more: number
}
export interface MergePage {
  rows: Array<{ row: string; name: string; features: ShownFeature[]; alike: Array<{ row: string; features: ShownFeature[] }> }>
  /** The row that the next page begins after; null: this is the last one. */
  next: string | null
  /** Rows after this page that wait to be looked at. */
  left: number
  /** Rows without a choice on no page: only one product has them, and no row of another one reads like them. */
  alone: number
}

const cut = (text: string, max: number) => (text.length > max ? `${Array.from(text).slice(0, max - 1).join('')}…` : text)
const shown = (f: ComparedFeature): ShownFeature => ({
  side: f.side,
  title: f.title,
  rules: f.rules.slice(0, MERGE_PAGE.rulesPerFeature).map((r) => ({ rule: r.id, ref: r.ref, text: cut(r.text.replace(/\s+/g, ' ').trim(), MERGE_PAGE.ruleChars), code: r.code })),
  more: Math.max(0, f.rules.length - MERGE_PAGE.rulesPerFeature),
})
const sidesOf = (r: ComparedRow) => new Set(r.features.map((f) => f.side))
const size = (value: unknown) => JSON.stringify(value).length

/** For each row that only one product has: the rows of the other products that read most like it. */
function alikeRows(rows: readonly ComparedRow[]): Map<string, string[]> {
  const alone = rows.filter((r) => r.open && r.toLookAt && sidesOf(r).size === 1)
  const text = (r: ComparedRow) => ({ id: r.id, title: r.features[0]!.title, rules: r.features.flatMap((f) => f.rules.map((x) => x.text)), code: r.features.flatMap((f) => f.rules.flatMap((x) => x.code?.replace(/:\d+$/, '') ?? [])) })
  const out = new Map<string, string[]>()
  const sideOf = (r: ComparedRow) => r.features[0]!.side
  for (const side of ['a', 'b'] as const) {
    // each two are compared once, from the side that comes first
    const others = alone.filter((r) => sideOf(r) > side)
    for (const [id, found] of mostAlike(alone.filter((r) => sideOf(r) === side).map(text), others.map(text), MERGE_PAGE.alike)) if (found.length > 0) out.set(id, found)
  }
  return out
}

/** The next rows to look at after `after`; `only`: just these, also when they were looked at. Null: `after` or one of `only` is not there. */
export function mergePage(rows: readonly ComparedRow[], query: { after?: string | undefined; only?: readonly string[] | undefined }): MergePage | null {
  const byId = new Map(rows.map((r) => [r.id, r]))
  if (query.after && !byId.has(query.after)) return null
  if (query.only?.some((id) => !byId.has(id))) return null
  const alike = alikeRows(rows)
  const worth = (r: ComparedRow) => (query.only ? query.only.includes(r.id) : r.toLookAt && (sidesOf(r).size > 1 || alike.has(r.id)))
  const from = query.after ? rows.indexOf(byId.get(query.after)!) + 1 : 0
  const waiting = rows.slice(from).filter(worth)
  const page: MergePage['rows'] = []
  let chars = 0
  for (const r of waiting) {
    if (page.length >= MERGE_PAGE.rows) break
    const row = {
      row: r.id,
      name: r.name,
      features: r.features.map(shown),
      alike: sidesOf(r).size > 1 ? [] : (alike.get(r.id) ?? []).map((id) => ({ row: id, features: byId.get(id)!.features.map(shown) })),
    }
    chars += size(row)
    if (page.length > 0 && chars > MERGE_PAGE.chars) break
    page.push(row)
  }
  const left = waiting.length - page.length
  const read = new Set([...alike.keys(), ...[...alike.values()].flat()])
  const alone = rows.filter((r) => r.open && r.toLookAt && sidesOf(r).size === 1 && !read.has(r.id)).length
  return { rows: page, next: left > 0 ? page.at(-1)!.row : null, left, alone }
}

export interface SaidOfRow {
  row: string
  difference?: string | undefined
  rules?: readonly string[] | undefined
  same?: string | undefined
}
export interface CheckedSaying {
  row: string
  difference: string | null
  rules: Array<{ id: string; text: string }>
  same: string | null
}

const SIDE_NAMES: Readonly<Record<MergeSide, string>> = { a: 'A', b: 'B', c: 'C' }

/** What the agent says of rows, checked; `issues` says for each what is wrong, and nothing is kept while there is one. */
export function checkSaid(rows: readonly ComparedRow[], said: readonly SaidOfRow[]): { said: CheckedSaying[]; issues: string[] } {
  const byId = new Map(rows.map((r) => [r.id, r]))
  const issues: string[] = []
  const seen = new Set<string>()
  const out = said.flatMap((s, n): CheckedSaying[] => {
    const wrong = (what: string) => {
      issues.push(`rows.${n}: ${what}`)
      return []
    }
    const row = byId.get(s.row.toLowerCase())
    if (!row) return wrong('there is no such row; use row of an answer.')
    if (seen.has(row.id)) return wrong('names a row twice.')
    seen.add(row.id)
    if (!row.open) return wrong('its feature is in the target already.')
    if ((s.difference === undefined) === (s.same === undefined)) return wrong('give either difference or same.')
    if (s.same !== undefined) {
      const other = byId.get(s.same.toLowerCase())
      if (!other || other.id === row.id) return wrong('same: names no other row.')
      if (!other.open) return wrong('same: the feature of that row is in the target already.')
      if (new Set([...sidesOf(row), ...sidesOf(other)]).size === 1) return wrong('same: both rows are of one product.')
      return [{ row: row.id, difference: null, rules: [], same: other.id }]
    }
    if (sidesOf(row).size < 2) return wrong('only one product has it, so there is no difference to describe.')
    const difference = s.difference!
    if (sentencePieces(difference).length > PRODUCT_MERGE_LIMITS.differenceSentences) return wrong(`difference: at most ${PRODUCT_MERGE_LIMITS.differenceSentences} sentences.`)
    const cited = new Set((s.rules ?? []).map((id) => id.toLowerCase()))
    const here = row.features.flatMap((f) => f.rules.map((r) => ({ ...r, side: f.side })))
    if ([...cited].some((id) => !here.some((r) => r.id === id))) return wrong('rules: names a rule that is not of this row.')
    for (const side of [...sidesOf(row)].sort()) {
      const mine = here.filter((r) => r.side === side)
      if (mine.length > 0 && !mine.some((r) => cited.has(r.id))) return wrong(`rules: name a rule of product ${SIDE_NAMES[side]} that this rests on.`)
    }
    return [{ row: row.id, difference, rules: here.filter((r) => cited.has(r.id)).map(({ id, text }) => ({ id, text })), same: null }]
  })
  return { said: issues.length > 0 ? [] : out, issues }
}
