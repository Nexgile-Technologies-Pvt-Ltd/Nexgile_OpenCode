/**
 * Two rules for one column: since 2024 the CRM gives its numbers in another shape, `K4711/24` in place of `C-004711`. One rule finds half of them, and one for each shape finds all.
 */
import { candidatesOf } from './candidates.ts'
import type { KeyRule } from './rule.ts'
import { chance, madeUpLike } from './shape.ts'
import { bestOf, FEW_KEYS, FITS, joins, meet, tryAll, type KeySide, type RawKey, type Tried } from './tried.ts'

/** A shape with fewer keys than this is a few wrong ones, and no shape of its own. */
const OFTEN = 0.1
/** From this share on, one rule is enough. */
const ENOUGH = 0.9
/** So many more keys have to find a partner, because two rules are harder to keep than one. */
const IS_WORTH = 0.1
/** Days that do not fit: a customer of before whose row was written anew. */
const WRONG_DAYS = 0.02

export interface ShapePart {
  rule: KeyRule
  keys: number
  found: number
  /** A key of this shape that somebody made up. */
  like: string
  /** The first day of this shape, when the days of the rows tell the shapes apart. The oldest one has none. */
  since?: string
}
export interface Split {
  side: 'lead' | 'other'
  parts: ShapePart[]
  /** The rule of the side that has one shape. */
  rule: KeyRule
}

/** Keys with the same texts and signs in the same places, whatever their numbers are and however long. */
const shapeOf = (key: RawKey): string => key.map((text) => (text ?? '').trim().replace(/[0-9]+/g, '9')).join('\0')

/** `share`: what one rule for all finds on each side. */
export function splitOf(lead: KeySide, other: KeySide, share: { lead: number; other: number }): Split | null {
  for (const side of ['lead', 'other'] as const) {
    if (share[side] >= ENOUGH) continue
    const found = side === 'lead' ? partsOf(lead, other, share.lead) : partsOf(other, lead, share.other)
    if (found) return { side, ...found }
  }
  return null
}

function partsOf(side: KeySide, one: KeySide, share: number): Omit<Split, 'side'> | null {
  const groups = [...Map.groupBy(side.keys.map((key, at) => ({ key, day: side.days?.[at] ?? null })), ({ key }) => shapeOf(key)).values()].filter((group) => group.length >= Math.max(FEW_KEYS, OFTEN * side.keys.length))
  if (groups.length < 2) return null
  const rulesOf = (keys: readonly RawKey[], isKey: boolean): Tried[] => tryAll({ keys, isKey }, candidatesOf(keys, [])).filter((rule) => !joins(rule))
  const own = groups.map((group) => rulesOf(group.map(({ key }) => key), side.isKey))
  // the other side has one rule for all shapes of this one, because the common key is one
  const tried = rulesOf(one.keys, one.isKey).map((rule) => ({ rule, met: own.map((rules) => bestOf(rules.map((mine) => meet(mine, rule)))!) }))
  const worth = ({ rule, met }: (typeof tried)[number]) => met.reduce((sum, { found, lead }) => sum + found[0] / side.keys.length - 0.01 * lead.cost, 0) - 0.01 * rule.cost
  const best = tried.reduce<(typeof tried)[number] | undefined>((before, now) => (before === undefined || worth(now) > worth(before) ? now : before), undefined)
  if (!best || best.met.reduce((sum, { found }) => sum + found[0], 0) / side.keys.length < Math.max(FITS, share + IS_WORTH)) return null
  const common = best.met.map(({ lead }) => lead.common)
  if (side.isKey && new Set(common.flatMap((keys) => [...keys])).size < common.reduce((sum, { size }) => sum + size, 0)) return null
  const next = chance(side.keys.length)
  const there = new Set(side.keys.map((key) => key.map((text) => text?.trim() ?? '').join(' ')))
  const parts = groups.map((group, at) => ({ group, part: { rule: best.met[at]!.lead.rule, keys: group.length, found: best.met[at]!.found[0], like: likeOf(group[0]!.key, there, next) } }))
  return { rule: best.rule.rule, parts: inTime(parts) }
}

/** A key in this shape that nobody has. Where all of them are taken, its shape alone: `A#`. */
function likeOf(key: RawKey, there: ReadonlySet<string>, next: (below: number) => number): string {
  for (let tries = 0; tries < 50; tries++) {
    const made = key.map((text) => madeUpLike(text?.trim() ?? '', next)).join(' ')
    if (!there.has(made)) return made
  }
  return key.map((text) => (text ?? '').trim().replace(/[0-9]/g, '#')).join(' ')
}

/** The shapes in the order of their days, when one begins where the one before it ends. */
function inTime(parts: { group: { day: string | null }[]; part: ShapePart }[]): ShapePart[] {
  const dated = parts.map(({ group, part }) => {
    const days = group.flatMap(({ day }) => (day === null ? [] : [day])).sort()
    const few = Math.floor(WRONG_DAYS * days.length)
    return { part, first: days[few], last: days[days.length - 1 - few] }
  }).sort((left, right) => ((left.first ?? '') < (right.first ?? '') ? -1 : 1))
  const isApart = dated.every(({ first }, at) => first !== undefined && (at === 0 || dated[at - 1]!.last! <= first))
  return dated.map(({ part, first }, at) => (isApart && at > 0 ? { ...part, since: first! } : part))
}
