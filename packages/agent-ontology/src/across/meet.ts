/**
 * Finds the key rules of a thing that lies in several sources, and proves them: asks each source for its keys, puts them beside each other in memory, and keeps what was counted.
 *
 * Each source is asked over the connection that was opened for it, with its limits. No key leaves this file.
 */
import type { Answer } from '../checks/rows.ts'
import { columnOf } from '../from-sql/describe.ts'
import { findRules, type Found, type NoRule } from './find-rule.ts'
import type { KeyCount, KeyEnds, KeyPlace, KeyQuestions, SomeKeys } from './keys.ts'
import { keyBy, type SideRule } from './rule.ts'
import { examplesOf, type ExamplePair } from './examples.ts'
import { heard, type NotHeard } from './heard.ts'
import { endsFor, endsOfOwn, waysOf, type EndWay } from './slice.ts'
import { splitOf, type Split } from './split.ts'
import type { KeySide, RawKey } from './tried.ts'

/** Keys of each side that are compared, when nobody says another number. */
export const MOST_KEYS = 10_000
/** From so many rows on, the database is asked about a part of the table. Is every source so large, the smallest one is asked as a whole. */
const VERY_LARGE = 20_000_000
const PART = 1_000_000
/** Keys that show what the keys of a large table look like. */
const LOOKED_AT = 2_000
/** When a slice by chance would have fewer keys of the side that names the other one, the slice is made for its keys. */
const FAIR = 200

export interface KeyEnd extends KeyPlace {
  /** The name of the source, for whoever reads the result. */
  source: string
  ask: KeyQuestions
  /** What the map says. Then no other rule is looked for, and with one on both sides only the keys are counted. */
  rule?: SideRule
}

export type { NotHeard }
export interface SideCount {
  source: string
  /** Rows that were counted. */
  rows: number
  /** They are a part of a table with about so many. Then nobody knows how many keys of the other side have no partner. */
  partOf?: number
  empty: number
  /** Rows with a text there that is too long for a key. */
  long: number
  keys: number
  /** Keys that were compared. Fewer than `keys`: a part of the table, the same one on both sides. */
  looked: number
  /** Of these: keys with exactly one row on the other side, with none, and with more than one. */
  one: number
  none: number
  several: number
  /** Keys that the rule makes the same as another one of their side, where each key is a row of its own, and among how many that was counted: those that were compared, or all of them. */
  same: number
  sameOf: number
}
export interface Proof {
  lead: SideCount
  other: SideCount
  /** Every key of both sides was compared. */
  all: boolean
}
/** How one thing is called on both sides. Real keys, for the one who asked with `common`: they stay in the memory and go to nobody. */
export interface CommonKey { lead: RawKey; other: RawKey }
export type Meeting =
  /** `split`: with a rule for each shape of one side more keys would meet. */
  | { ok: true; lead: SideRule; other: SideRule; byChance: number; proof: Proof; examples: ExamplePair[]; split?: Split; common?: CommonKey[] }
  | ({ ok: false; proof?: Proof; split?: Split } & (NoRule | { why: 'not_asked'; source: string; because: NotHeard } | { why: 'no_keys'; source: string } | { why: 'no_ends' }))

class NotAsked extends Error {
  constructor(readonly end: KeyEnd, readonly because: NotHeard) { super('not asked') }
}
/** The answer of a source, or that there is none: then the others go on. */
async function must<T>(end: KeyEnd, asked: Promise<Answer<T>>): Promise<T> {
  const answer = await heard(asked)
  if (!answer.ok) throw new NotAsked(end, answer.why)
  return answer.value
}

interface Side { end: KeyEnd; count: KeyCount }
interface Compared { lead: SomeKeys; others: SomeKeys[]; all: boolean; sameEnd: number }

export interface MeetOptions {
  /** Keys of each side that are compared. */
  most?: number
  /** Rows from which on a part is enough, and how many that are. */
  veryLarge?: number
  part?: number
  /** So many keys that were found on both sides come along, spread over all of them. */
  common?: number
}

/** The rule of the leading source and one for each of the others. A source that does not answer says so, and the others go on. */
export async function findKeyRules(leading: KeyEnd, following: readonly KeyEnd[], { most = MOST_KEYS, veryLarge = VERY_LARGE, part = PART, common = 0 }: MeetOptions = {}): Promise<Meeting[]> {
  const rowsOf = ({ table }: KeyEnd) => table.rows.count ?? 0
  const smallest = [leading, ...following].reduce((small, end) => (rowsOf(end) < rowsOf(small) ? end : small))
  const [lead, ...others] = [leading, ...following].map((end) => (end !== smallest && rowsOf(end) >= veryLarge ? { ...end, part } : end)) as [KeyEnd, ...KeyEnd[]]
  const failedWith = (error: unknown): Meeting => { if (error instanceof NotAsked) return { ok: false, why: 'not_asked', source: error.end.source, because: error.because }; throw error }
  const count = async (end: KeyEnd): Promise<Side | Meeting> => {
    try {
      const counted = await must(end, end.ask.count(end))
      return counted.keys === 0 ? { ok: false, why: 'no_keys', source: end.source } : { end, count: counted }
    } catch (error) { return failedWith(error) }
  }
  const [own, all] = await Promise.all([count(lead), Promise.all(others.map(count))])
  if ('ok' in own) return others.map(() => own)
  const met = new Map<Side, Meeting>()
  for (let asked = all.filter((side): side is Side => !('ok' in side)); asked.length > 0; ) {
    try {
      const found = await meetAll(own, asked, most, common)
      asked.forEach((side, at) => met.set(side, found[at]!))
      break
    } catch (error) {
      const why = failedWith(error)
      // one of the others stopped in the middle: it says so, and the rest goes on without it
      const gone = asked.filter(({ end }) => end === (error as NotAsked).end)
      for (const side of gone.length > 0 ? gone : asked) met.set(side, why)
      asked = gone.length > 0 ? asked.filter((side) => !gone.includes(side)) : []
    }
  }
  return all.map((side) => ('ok' in side ? side : met.get(side)!))
}
export const findKeyRule = async (lead: KeyEnd, other: KeyEnd, options?: MeetOptions): Promise<Meeting> => (await findKeyRules(lead, [other], options))[0]!

async function meetAll(own: Side, others: readonly Side[], most: number, common: number): Promise<Meeting[]> {
  let best: Meeting[] | undefined
  for await (const compared of comparisons(own, others, most)) {
    const found = findRules(sideOf(compared.lead, own), compared.others.map((keys, at) => sideOf(keys, others[at]!)), { sameEnd: compared.sameEnd })
    const now = found.map((one, at) => meetingOf(one, own, others[at]!, compared, at, common))
    best = best === undefined ? now : best.map((before, at) => (isBetter(now[at]!, before) ? now[at]! : before))
    if (best.every(({ ok }) => ok)) break
  }
  if (best === undefined) return others.map(() => ({ ok: false, why: 'no_ends' }))
  return Promise.all(best.map((one, at) => (one.ok && !one.proof.all ? withWhole(one, own, others[at]!) : one)))
}

/** Of a part of the keys nobody sees that two of the rest become one. So each database says it for all of them. */
async function withWhole(meeting: Extract<Meeting, { ok: true }>, lead: Side, other: Side): Promise<Meeting> {
  const wholeOf = async ({ end, count }: Side, rule: SideRule, side: SideCount): Promise<SideCount> => {
    if (!count.isKey || changesNothing(rule)) return side
    const whole = await heard(end.ask.joined(end, rule))
    return whole.ok ? { ...side, same: whole.value.same, sameOf: whole.value.rows } : side
  }
  const { proof, lead: mine, other: theirs, byChance } = meeting
  const [left, right] = await Promise.all([wholeOf(lead, mine, proof.lead), wholeOf(other, theirs, proof.other)])
  if (left.same === 0 && right.same === 0) return { ...meeting, proof: { ...proof, lead: left, other: right } }
  const found = (side: SideCount, rule: SideRule) => ({ rule, keys: side.looked, found: side.one + side.several, same: side.same, empty: 0 })
  return { ok: false, why: 'joins', pair: { lead: found(left, mine), other: found(right, theirs), byChance }, proof: { ...proof, lead: left, other: right } }
}
const changesNothing = ({ columns: _, numbers: _numbers, join: _join, by_field, ...rule }: SideRule): boolean => Object.values(rule).every((one) => one === undefined) && Object.keys(by_field ?? {}).length === 0

const sideOf = ({ keys }: SomeKeys, { end, count: { isKey } }: Side): KeySide => ({ keys: keys.map(({ key }) => key), isKey, numbers: numbersIn(end), ...(end.rule === undefined ? {} : { rule: { ...end.rule, ...(numbersIn(end).length > 0 ? { numbers: numbersIn(end) } : {}) } }), ...(end.day === undefined ? {} : { days: keys.map(({ day }) => day ?? null) }) })

/** Of a number a database gives a text, and `4711.00` is `4711`. */
const numbersIn = ({ table, columns }: KeyEnd): number[] => columns.flatMap((name, at) => (['integer', 'decimal'].includes(columnOf(table, name)?.kind ?? '') ? [at] : []))

/** The keys to compare: all of them, or slices of both sides in one way after the other, until a rule fits. */
async function* comparisons(own: Side, others: readonly Side[], wanted: number): AsyncGenerator<Compared> {
  const sides = [own, ...others]
  // one more than are compared is asked for, which shows that there are more
  const allowed = Math.min(...sides.map(({ end }) => end.ask.most ?? Number.POSITIVE_INFINITY))
  const most = Math.min(wanted, allowed - 1)
  const ask = async (side: Side, ends?: KeyEnds): Promise<SomeKeys> => must(side.end, side.end.ask.keys(side.end, most, ends))
  if (sides.every(({ count }) => count.keys <= most)) {
    const [lead, ...rest] = await Promise.all(sides.map((side) => ask(side)))
    yield { lead: lead!, others: rest, all: true, sameEnd: 0 }
    return
  }
  const looks = await Promise.all(sides.map((side) => must(side.end, side.end.ask.look(side.end, Math.min(LOOKED_AT, allowed)))))
  const columnsOf = (at: number) => sides[at]!.end.columns.map((_, column) => column).toReversed()
  const ways = looks.map((keys, at) => columnsOf(at).flatMap((column) => waysOf(textsOf(keys, column)).map((way) => ({ column, way }))))
  const largest = Math.max(...sides.map(({ count }) => count.keys))
  const tries = Math.max(...ways.slice(1).map((list) => list.length))
  // Few claims beside many orders: ends by chance leave next to none of them. Only for the side that follows, because of the one that leads nobody could say then how many find no partner
  const [first] = others
  if (first && others.length === 1 && (first.count.keys * most) / largest < Math.min(FAIR, most / 2)) {
    let isCompared = false
    for (const mine of ways[0]!) for (const theirs of ways[1]!) {
      const ends = endsOfOwn(textsOf(looks[1]!, theirs.column), theirs.way, largest, most)
      if (ends === null) continue
      const slice = (some: readonly string[]) => Promise.all([ask(own, endsIn(mine, some)), ask(first, endsIn(theirs, some))])
      let [lead, rest] = await slice(ends)
      // more keys end like these than like others: without all of them a partner could be missing
      for (const each of [2, 8]) if (!lead.all) [lead, rest] = await slice(ends.filter((_, at) => at % each === 0))
      if (!lead.all) continue
      isCompared = true
      yield { lead, others: [rest], all: false, sameEnd: mine.way === null ? ends[0]!.length : 0 }
    }
    if (isCompared) return
  }
  for (const mine of ways[0]!) {
    const ends = endsFor(textsOf(looks[0]!, mine.column), mine.way, largest, most)
    if (ends === null) continue
    for (let turn = 0; turn < tries; turn++) {
      const at = [mine, ...ways.slice(1).map((list) => list[Math.min(turn, list.length - 1)] ?? { column: 0, way: null })]
      const [lead, ...rest] = await Promise.all(sides.map((side, index) => ask(side, endsIn(at[index]!, ends))))
      yield { lead: lead!, others: rest, all: false, sameEnd: mine.way === null ? ends[0]!.length : 0 }
    }
  }
}
const textsOf = (keys: readonly RawKey[], column: number): string[] => keys.map((key) => key[column] ?? '').filter((text) => text !== '')
const endsIn = ({ column, way }: { column: number; way: EndWay }, ends: readonly string[]): KeyEnds => ({ column, ...(way === null ? {} : { without: way }), in: ends })

function meetingOf(found: Found, own: Side, other: Side, compared: Compared, at: number, common: number): Meeting {
  const theirs = compared.others[at]!
  const [lead, side] = [sideOf(compared.lead, own), sideOf(theirs, other)]
  const shareOf = ({ one, several, looked }: SideCount) => (looked === 0 ? 0 : (one + several) / looked)
  const split = (proof?: Proof) => { const two = splitOf(lead, side, proof ? { lead: shareOf(proof.lead), other: shareOf(proof.other) } : { lead: 0, other: 0 }); return two ? { split: two } : {} }
  const proofOf = (left: SideRule, right: SideRule): Proof => prove({ ...own, keys: compared.lead, rule: left }, { ...other, keys: theirs, rule: right }, compared.all)
  if (found.ok) {
    const [mine, rule] = [found.lead.rule, found.other.rule]
    const proof = proofOf(mine, rule)
    return { ok: true, lead: mine, other: rule, byChance: found.byChance, proof, examples: examplesOf({ keys: lead.keys, rule: mine }, { keys: side.keys, rule }), ...split(proof), ...(common > 0 ? { common: commonOf({ keys: lead.keys, rule: mine }, { keys: side.keys, rule }, common) } : {}) }
  }
  return found.why === 'joins' || found.why === 'few_partners' ? { ...found, proof: proofOf(found.pair.lead.rule, found.pair.other.rule) } : found.why === 'no_rule' ? { ...found, ...split() } : found
}

/** One part of two large tables says more than another one: a rule that fits, one that makes two keys the same, or the one by which more keys meet. */
function isBetter(now: Meeting, before: Meeting): boolean {
  const worth = (one: Meeting) => (one.ok ? 3 : one.why === 'joins' ? 2 : one.why === 'few_partners' ? Math.max(...[one.pair.lead, one.pair.other].map(({ found, keys }) => found / keys)) : -1)
  return worth(now) > worth(before)
}

function commonOf(lead: { keys: readonly RawKey[]; rule: SideRule }, other: { keys: readonly RawKey[]; rule: SideRule }, most: number): CommonKey[] {
  const there = new Map<string, RawKey>()
  for (const key of other.keys) { const common = keyBy(other.rule, key); if (common !== null && !there.has(common)) there.set(common, key) }
  const all = lead.keys.flatMap((key) => { const partner = there.get(keyBy(lead.rule, key) ?? ''); return partner ? [{ lead: key, other: partner }] : [] })
  const each = all.length / most
  return each <= 1 ? all : Array.from({ length: most }, (_, at) => all[Math.floor(at * each)]!)
}

/** How many keys of each side find one row, none or several on the other one. */
function prove(lead: Side & { keys: SomeKeys; rule: SideRule }, other: Side & { keys: SomeKeys; rule: SideRule }, all: boolean): Proof {
  const commonOf = ({ keys: { keys }, rule }: typeof lead) => keys.map(({ key, rows }) => ({ common: keyBy(rule, key), rows }))
  const [left, right] = [commonOf(lead), commonOf(other)]
  const rowsOf = (keys: typeof left) => { const rows = new Map<string, number>(); for (const { common, rows: n } of keys) if (common !== null) rows.set(common, (rows.get(common) ?? 0) + n); return rows }
  const countOf = ({ end, count }: Side, keys: typeof left, there: ReadonlyMap<string, number>): SideCount => {
    const partners = keys.map(({ common }) => (common === null ? 0 : (there.get(common) ?? 0)))
    const different = new Set(keys.flatMap(({ common }) => (common === null ? [] : [common])))
    return {
      source: end.source, rows: count.rows, ...(end.part === undefined ? {} : { partOf: end.table.rows.count! }), empty: count.empty, long: count.long, keys: count.keys, looked: keys.length,
      one: partners.filter((n) => n === 1).length, none: partners.filter((n) => n === 0).length, several: partners.filter((n) => n > 1).length, same: count.isKey ? keys.filter(({ common }) => common !== null).length - different.size : 0, sameOf: keys.length,
    }
  }
  return { lead: countOf(lead, left, rowsOf(right)), other: countOf(other, right, rowsOf(left)), all: all && [lead, other].every(({ end, keys }) => keys.all && end.part === undefined) }
}
