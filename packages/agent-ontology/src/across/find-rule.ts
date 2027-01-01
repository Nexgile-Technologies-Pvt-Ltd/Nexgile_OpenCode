/**
 * Finds the key rule by which the keys of several sources meet: `C-004711` of the CRM and `0000004711` of the ERP (ONE-2, docs/cloud/company-map-keys.md).
 *
 * It looks at keys in memory and gives a rule and counts. No key is in what it gives.
 */
import { candidatesOf, type Hints } from './candidates.ts'
import type { SideRule } from './rule.ts'
import { chance, isSign, madeUpLike } from './shape.ts'
import { bestOf, FEW_KEYS, fits, FITS, joins, meet, tryAll, type KeySide, type Met, type RawKey, type Tried } from './tried.ts'

export interface SideFound {
  rule: SideRule
  keys: number
  /** Keys that find a partner. */
  found: number
  /** Keys that the rule makes the same as another one of this side, where each key is a row of its own, and keys of which it leaves nothing. */
  same: number
  empty: number
}
export interface PairFound {
  lead: SideFound
  other: SideFound
  /** The share of made-up keys in the same shape that find a partner too: numbers without gaps meet whatever they mean. */
  byChance: number
}
export type NoRule =
  | { why: 'few_keys' | 'no_rule' }
  /** One digit at the end makes the difference, and no step of a rule can count it away. */
  | { why: 'check_digit'; side: 'lead' | 'other' }
  /** The rule that finds the most partners makes two keys of one side the same. */
  | { why: 'joins'; pair: PairFound }
  /** The rules that the map says let less than half of the keys meet. */
  | { why: 'few_partners'; pair: PairFound }
export type Found = ({ ok: true } & PairFound) | ({ ok: false } & NoRule)

export interface FindOptions {
  /** The keys are those that end in the same few ways, so that both sides show the same ones: so many letters at their end. */
  sameEnd?: number
}

/** What the keys of one column say about a key of several: signs that most of them have, and how long numbers with zeros in front are in them. */
function hintsOf(sides: readonly KeySide[]): Hints {
  const often = <One>(of: (key: string) => Iterable<One>, share: number, most: number): One[] => [...new Set(sides.flatMap(({ keys }) => {
    const counts = new Map<One, number>()
    for (const key of keys) if (key.length === 1) for (const one of new Set(of(key[0]?.trim() ?? ''))) counts.set(one, (counts.get(one) ?? 0) + 1)
    return [...counts].filter(([, count]) => count >= share * keys.length).sort(([, left], [, right]) => right - left).map(([one]) => one)
  }))].slice(0, most)
  const lengths = (key: string) => (key.match(/(?<![0-9])0[0-9]{1,39}(?![0-9])/g) ?? []).map((number) => number.length)
  return { between: often((key) => [...key].filter(isSign), 0.5, 6), lengths: often(lengths, 0.2, 2) }
}

/** So many keys are looked up at most for two sides. Far more than real keys need, and a few seconds of work. */
const MOST_LOOKUPS = 100_000_000
/** The plainest rules of both sides, as many as can all be tried with one another. */
function within(left: readonly Tried[], right: readonly Tried[], keys: number): [Tried[], Tried[]] {
  const pairs = MOST_LOOKUPS / Math.max(1, keys)
  const even = Math.floor(Math.sqrt(pairs))
  const [few, many] = [Math.min(left.length, right.length), Math.max(left.length, right.length)]
  const most = few * many <= pairs ? many : Math.max(even, Math.floor(pairs / few))
  const plain = (rules: readonly Tried[]) => (rules.length <= most ? [...rules] : rules.toSorted((one, other) => one.cost - other.cost).slice(0, most))
  return [plain(left), plain(right)]
}

/**
 * Both sides take the same signs off, next to what stays: "C-773" and "00773". Gives both rules without them, and null where they do not. Finds that pair as many partners, it says the same
 * of these keys, and holds for the next range of numbers too. Where it is refused, because it makes two customers one, the other one would only hide that.
 */
function withoutTheSame({ strip: left = '', strip_end: leftEnd = '', ...lead }: SideRule, { strip: right = '', strip_end: rightEnd = '', ...other }: SideRule): [SideRule, SideRule] | null {
  const alike = (at: (text: string, place: number) => string | undefined, one: string, two: string): number => {
    let count = 0
    while (count < one.length && count < two.length && !isSign(at(one, count)!) && at(one, count)!.toUpperCase() === at(two, count)!.toUpperCase()) count++
    return count
  }
  const [front, end] = [alike((text, place) => text.at(-1 - place), left, right), alike((text, place) => text[place], leftEnd, rightEnd)]
  if (front + end === 0) return null
  const less = (rule: SideRule, strip: string, stripEnd: string): SideRule => ({ ...rule, ...(strip.length > front ? { strip: strip.slice(0, strip.length - front) } : {}), ...(stripEnd.length > end ? { strip_end: stripEnd.slice(end) } : {}) })
  return [less(lead, left, leftEnd), less(other, right, rightEnd)]
}

/**
 * The rule of the leading side and one for each other side. The leading side has one rule for all of them, because a thing has one common key. A side that fits
 * none of its rules says why, and does not disturb the others.
 */
export function findRules(lead: KeySide, others: readonly KeySide[], { sameEnd = 0 }: FindOptions = {}): Found[] {
  const filled = (side: KeySide): KeySide => ({ ...side, keys: side.keys.filter((key) => key.some((part) => part !== null && part.trim() !== '')) })
  const [own, all] = [filled(lead), others.map(filled)]
  const hints = hintsOf([own, ...all])
  const rulesOf = (side: KeySide): Tried[] => (side.rule ? tryAll(side, [side.rule]) : side.keys.length >= FEW_KEYS ? tryAll(side, candidatesOf(side, hints)) : [])
  const every = rulesOf(own)
  const limited = all.map((side) => within(every, rulesOf(side), own.keys.length + side.keys.length))
  const sides = limited.map(([, rules]) => rules)
  const leads = limited.reduce((fewest, [rules]) => (rules.length < fewest.length ? rules : fewest), every)

  const plainer = [own, ...all].map(() => new Map<string, Tried>())
  const triedAs = (side: KeySide, at: number, rule: SideRule): Tried => {
    const name = JSON.stringify(rule)
    const known = plainer[at]!.get(name) ?? tryAll(side, [rule])[0]!
    plainer[at]!.set(name, known)
    return known
  }
  /** The best of these rules with one of the leading side. What the map says is taken as it is. */
  const bestWith = (one: Tried, rules: readonly Tried[], at: number): Met | undefined => bestOf(rules.flatMap((rule) => {
    const met = meet(one, rule)
    const less = own.rule || all[at]!.rule || !fits(met) ? null : withoutTheSame(one.rule, rule.rule)
    return less && meet(triedAs(own, 0, less[0]), triedAs(all[at]!, at + 1, less[1])).share >= met.share ? [] : [met]
  }))

  // what each rule of the leading side reaches with the best rule of each other side
  const table = leads.map((one) => ({ one, met: sides.map((rules, at) => bestWith(one, rules.filter((rule) => !joins(rule)), at)) }))
  const sum = (met: readonly (Met | undefined)[]) => met.reduce((total, one) => total + (fits(one) ? one.worth : 0), 0)
  const allowed = table.filter(({ one }) => !joins(one))
  const chosen = allowed.reduce<(typeof table)[number] | undefined>((best, row) => (best === undefined || sum(row.met) > sum(best.met) ? row : best), undefined)

  return sides.map((rules, at): Found => {
    if (rules.length === 0 || leads.length === 0 || own.keys.length === 0 || all[at]!.keys.length === 0) return { ok: false, why: 'few_keys' }
    if (own.rule && all[at]!.rule) return counted(leads[0]!, rules[0]!, sameEnd)
    const met = chosen?.met[at]
    if (fits(met)) return { ok: true, ...pairOf(met, sameEnd) }
    const joining = bestOf(leads.flatMap((one) => bestWith(one, rules.filter((rule) => joins(one) || joins(rule)), at) ?? []).filter(fits))
    const refused = joining && pairOf(joining, sameEnd)
    // what is left of two codes are a few digits, which meet by chance and say nothing about a rule
    if (refused && refused.byChance < joining.share / 3) return { ok: false, why: 'joins', pair: refused }
    const side = (['lead', 'other'] as const).find((name) => isCheckDigit(name, own, all[at]!, hints))
    return side ? { ok: false, why: 'check_digit', side } : { ok: false, why: 'no_rule' }
  })
}
/** How many keys meet by the rules that the map says. */
function counted(lead: Tried, other: Tried, sameEnd: number): Found {
  const met = meet(lead, other)
  const pair = pairOf(met, sameEnd)
  if (joins(lead) || joins(other)) return { ok: false, why: 'joins', pair }
  return met.share >= FITS ? { ok: true, ...pair } : { ok: false, why: 'few_partners', pair }
}
export const findRule = (lead: KeySide, other: KeySide, options?: FindOptions): Found => findRules(lead, [other], options)[0]!

function pairOf({ lead, other, found }: Met, sameEnd: number): PairFound {
  const side = (one: Tried, count: number): SideFound => ({ rule: one.rule, keys: one.keys.length, found: count, same: one.same, empty: one.empty })
  return { lead: side(lead, found[0]), other: side(other, found[1]), byChance: byChance(lead, other, found[0] / lead.keys.length >= found[1] / other.keys.length, sameEnd) }
}

const MADE_UP = 400
/** Numbers of the same size on one side, which nobody has given: so many of them find a partner on the other side. */
function byChance(lead: Tried, other: Tried, isLead: boolean, sameEnd: number): number {
  const [from, to] = isLead ? [lead, other] : [other, lead]
  const own = [...from.common]
  const next = chance(own.length)
  const made = Array.from({ length: MADE_UP }, () => { const key = own[next(own.length)]!; return `${madeUpLike(key.slice(0, key.length - sameEnd), next)}${key.slice(key.length - sameEnd)}` })
  return made.filter((key) => to.common.has(key)).length / made.length
}

/** Whether all would be well without the last digit of one side: a digit that is worked out of the others. */
function isCheckDigit(name: 'lead' | 'other', lead: KeySide, other: KeySide, hints: Hints): boolean {
  const own = (name === 'lead' ? lead : other).keys
  if (own.filter((key) => /[0-9X]$/.test(key.at(-1)?.trim() ?? '')).length < 0.9 * own.length) return false
  const without = (side: KeySide): KeySide => ({ ...side, keys: side.keys.map((key) => key.map((part, at) => (at === key.length - 1 ? part!.trim().replace(/[0-9X]$/, '') : part))) })
  const [left, right] = name === 'lead' ? [without(lead), other] : [lead, without(other)]
  const rulesOf = (side: KeySide) => tryAll(side, candidatesOf(side, hints)).filter((one) => !joins(one))
  const best = bestOf(rulesOf(left).flatMap((one) => rulesOf(right).map((rule) => meet(one, rule))))
  return fits(best) && best.share >= 0.9 && byChance(best.lead, best.other, best.found[0] / best.lead.keys.length >= best.share, 0) < best.share / 2
}
