/**
 * A link that a person draws from one box of the map to another one (GRF-2, docs/cloud/company-map-graph.md): which column of one side holds the key of the other one, by which rule, and
 * how many of its keys find a partner there. The sources are asked at once, so that whoever draws it sees what it is worth before it stands in the map.
 *
 * Nothing but counts and the texts of a rule is in what it gives.
 */
import type { LINK_MANY } from '@nexgile/agent-spec/schema'
import { canonicalText } from '../entry/canonical.ts'
import { columnOf, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { sameWord, wordsOf } from '../from-sql/names.ts'
import { findKeyRule, type KeyEnd, type Meeting } from './meet.ts'
import { inTurns, looksLikeKey, placeIn, type Source } from './profile.ts'
import type { SideRule } from './rule.ts'
import { aboutOf, pointsTo } from './words.ts'

/** A table in which one side of the link lies. A thing has one for each of its parts. */
export interface DrawnPlace {
  source: Source
  table: TableDescription
  /** The columns that the map knows of it. No other one is tried. */
  columns: readonly string[]
  key: readonly string[]
  /** How its key becomes the common one of the thing. */
  rule?: SideRule
  /** Several of its rows are one thing, and only the first of them counts: a key finds that one, however many have it. */
  isFirst?: boolean
}
export interface DrawnEnd {
  title: string
  /** A thing has a key that all its sources share, so a rule can lead to it. Two objects are compared as they are, inside of one source. */
  isThing: boolean
  /** It becomes a thing with this link, so how its own key becomes the common one is still open. */
  isNew?: boolean
  /** That of the part that leads stands first. */
  places: readonly DrawnPlace[]
}
type Side = 'from' | 'to'
export interface DrawnLink {
  /** The side whose columns hold the key of the other one. */
  holds: Side
  /** The place of it among those of its side. */
  place: number
  columns: string[]
  /** How its key becomes that of the other side. Without a step it is compared as it is. */
  rule: SideRule
  /** How the key of the other side becomes the common one: as it was said, or found for one that becomes a thing. */
  keyRule: SideRule
  many: (typeof LINK_MANY)[number]
  /** Different keys on the side that holds them, and how many of those that were compared find one row, none or several. */
  count: { keys: number; looked: number; one: number; none: number; several: number; empty: number }
  /** Every key was compared. */
  all: boolean
  /** The share of made-up keys in the same shape that find a partner too. */
  byChance: number
}
export type NoLink =
  /** Two objects in two sources: one of them has to be a thing. */
  | 'two_sources'
  /** The other side has no key, or nobody has written it down. */
  | 'no_key'
  /** No column there could hold the key of the other side. */
  | 'no_column'
  /** There are columns, and by no rule do half of their keys meet. */
  | 'no_rule'
  /** The sources have no rows there, or the column is empty in all of them. */
  | 'no_keys'
export type Drawn =
  | { ok: true; link: DrawnLink; /** What holds too, the next best first. */ others: DrawnLink[] }
  | { ok: false; why: NoLink }
  /** A source gave no answer. */
  | { ok: false; why: 'not_asked'; source: string; because: Extract<Meeting, { why: 'not_asked' }>['because'] }

/** What a person has chosen already: then only this is looked at. Without a rule one is looked for. */
export interface Chosen { holds: Side; place: number; columns: readonly string[]; rule?: SideRule }
export interface DrawnOptions { chosen?: Chosen; atOnce?: number; /** After this moment nothing new is asked. */ until?: () => boolean }

/** Columns that are tried for one link. Each costs every source some questions. */
const MOST_TRIED = 8
const OTHERS = 3
/** With so many partners nobody looks for a better column. */
const GOOD = 0.8
const LEAST = 0.5

interface Try { holds: Side; place: number; from: DrawnPlace; columns: readonly string[]; to: DrawnPlace; rule?: SideRule; toThing: boolean; toNew: boolean; likely: number }

const other = (side: Side): Side => (side === 'from' ? 'to' : 'from')
const AS_IT_IS: SideRule = {}

/** How much the name of a column says that it means the other side: its name or a word for it is in there, or it is called like the key. */
function likelyFor(column: string, { table, key }: DrawnPlace, title: string): number {
  const words = wordsOf(column)
  const about = new Set(aboutOf(table.name, table.comment).things)
  const names = [...wordsOf(table.name), ...wordsOf(title)]
  return (pointsTo(column).some((group) => about.has(group)) ? 4 : 0) + (words.some((word) => word.length > 2 && names.some((name) => sameWord(word, name))) ? 3 : 0) + (key.length === 1 && wordsOf(key[0]!).join() === words.join() ? 2 : 0)
}

/** What can be tried in one direction, the most likely column first. */
function triesOf(holds: Side, ends: Record<Side, DrawnEnd>): Try[] | NoLink {
  const [own, target] = [ends[holds], ends[other(holds)]]
  const to = target.places[0]
  if (!to || to.key.length === 0) return 'no_key'
  const tries = own.places.flatMap((from, place): Try[] => {
    if (!target.isThing && from.source !== to.source) return []
    const base = { holds, place, from, to, toThing: target.isThing, toNew: target.isNew === true }
    const isSame = from.source === to.source && placeOf(from.table) === placeOf(to.table)
    // what the database declares itself is certain
    const declared = from.source !== to.source ? [] : from.table.foreignKeys.filter((one) => placeOf(one.to) === placeOf(to.table) && one.toColumns.join('\0') === to.key.join('\0') && one.columns.every((name) => from.columns.includes(name)))
    if (declared.length > 0) return declared.map(({ columns }) => ({ ...base, columns, likely: 10 }))
    if (to.key.length > 1) return []
    return from.columns.flatMap((name): Try[] => {
      const column = columnOf(from.table, name)
      if (!column || (isSame && to.key[0] === name)) return []
      const likely = likelyFor(name, to, target.title)
      // the own key of a table seldom means something else, but for a table that says more about the same thing
      return likely === 0 && (!looksLikeKey(column) || from.key.join() === name) ? [] : [{ ...base, columns: [name], likely: from.key.join() === name ? likely - 3 : likely }]
    })
  })
  return tries.length > 0 ? tries : !target.isThing && own.places.every(({ source }) => source !== to.source) ? 'two_sources' : 'no_column'
}

const endIn = ({ source, table }: DrawnPlace, columns: readonly string[], rule?: SideRule): KeyEnd => ({ ...placeIn(source, table, columns), source: source.name, ask: source.ask, ...(rule && { rule }) })

/** What a meeting says of the side that holds the keys. Null when nothing was compared, and when the key of the other side would make one of two of its rows. */
function linkOf({ holds, place, columns, to }: Pick<Try, 'holds' | 'place' | 'columns' | 'to'>, meeting: Meeting): DrawnLink | null {
  if (!meeting.proof || (!meeting.ok && meeting.proof.lead.same > 0)) return null
  const side = meeting.proof.other
  const [keyRule, rule, byChance] = meeting.ok ? [meeting.lead, meeting.other, meeting.byChance] : 'pair' in meeting ? [meeting.pair.lead.rule, meeting.pair.other.rule, meeting.pair.byChance] : [AS_IT_IS, AS_IT_IS, 0]
  const [one, more] = to.isFirst ? [side.one + side.several, 0] : [side.one, side.several]
  const [several, back] = [side.rows - side.empty - side.long > side.keys, more > 0]
  const many = several && back ? 'both' : several ? holds : back ? other(holds) : 'none'
  return { holds, place, columns: [...columns], rule, keyRule, many, count: { keys: side.keys, looked: side.looked, one, none: side.none, several: more, empty: side.empty }, all: meeting.proof.all || side.looked === side.keys, byChance }
}
export const shareOf = ({ count: { looked, one, several } }: Pick<DrawnLink, 'count'>): number => (looked === 0 ? 0 : (one + several) / looked)
const worth = (link: DrawnLink): number => shareOf(link) - link.byChance / 2

export async function linkBetween(ends: Record<Side, DrawnEnd>, { chosen, atOnce = 2, until = () => false }: DrawnOptions = {}): Promise<Drawn> {
  const met = async ({ from, columns, to, rule, toThing, toNew }: Try): Promise<Meeting> => {
    const by = (own?: SideRule, its: SideRule | undefined = to.rule ?? AS_IT_IS) => findKeyRule(endIn(to, to.key, its), endIn(from, columns, own))
    const meeting = await (toNew && to.rule === undefined ? findKeyRule(endIn(to, to.key), endIn(from, columns, rule)) : by(toThing ? rule : AS_IT_IS))
    // out of a handful of keys nobody can find a rule. Whether they are the same as they are can be seen in one
    return !meeting.ok && meeting.why === 'few_keys' ? by(AS_IT_IS) : meeting
  }
  if (chosen) {
    const [from, target] = [ends[chosen.holds].places[chosen.place], ends[other(chosen.holds)]]
    const to = target.places[0]
    if (!from || !to || to.key.length === 0) return { ok: false, why: 'no_key' }
    if (!target.isThing && from.source !== to.source) return { ok: false, why: 'two_sources' }
    if (chosen.columns.length === 0 || !chosen.columns.every((name) => columnOf(from.table, name))) return { ok: false, why: 'no_column' }
    const asked: Try = { ...chosen, from, to, toThing: target.isThing, toNew: target.isNew === true, likely: 0 }
    const meeting = await met(asked)
    const link = linkOf(asked, meeting)
    return link ? { ok: true, link, others: [] } : failed([meeting])
  }

  const directions = (['from', 'to'] as const).map((side) => triesOf(side, ends))
  const tries = directions.flatMap((one) => (typeof one === 'string' ? [] : one)).sort((a, b) => b.likely - a.likely).slice(0, MOST_TRIED)
  if (tries.length === 0) return { ok: false, why: (['no_column', 'no_key', 'two_sources'] as const).find((why) => directions.includes(why)) ?? 'no_column' }
  const found: DrawnLink[] = []
  const meetings: Meeting[] = []
  // columns whose names say the same are tried together, and the next ones only when none of these fits
  for (const group of Map.groupBy(tries, ({ likely }) => Math.sign(Math.max(0, likely))).values()) {
    await inTurns(group, atOnce, async (one) => {
      if (until()) return
      const meeting = await met(one)
      meetings.push(meeting)
      const link = linkOf(one, meeting)
      if (link && shareOf(link) >= LEAST) found.push(link)
    })
    if (found.some((link) => worth(link) >= GOOD - 0.1)) break
  }
  const nameOf = ({ holds, place, columns }: DrawnLink) => canonicalText([holds, String(place), ...columns])
  const [link, ...others] = found.sort((a, b) => worth(b) - worth(a) || (nameOf(a) < nameOf(b) ? -1 : 1))
  return link ? { ok: true, link, others: others.slice(0, OTHERS) } : failed(meetings)
}

/** Why none of them is a link: a source without an answer comes first, because then nobody knows. */
function failed(meetings: readonly Meeting[]): Drawn {
  const asked = meetings.find((one): one is Extract<Meeting, { why: 'not_asked' }> => !one.ok && one.why === 'not_asked')
  if (asked) return { ok: false, why: 'not_asked', source: asked.source, because: asked.because }
  return { ok: false, why: meetings.length > 0 && meetings.every((one) => !one.ok && one.why === 'no_keys') ? 'no_keys' : 'no_rule' }
}
