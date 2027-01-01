/**
 * Columns of one source that hold the key of a thing which only another source has: the tickets name a customer, and the customers are in the CRM. A source that has a table of
 * these things itself needs no such link: its own one leads there.
 */
import { columnOf, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { LEAST_SURE, WITH_A_WARNING, type Against } from './judge.ts'
import type { Meeting } from './meet.ts'
import { findKeyRule } from './meet.ts'
import { inTurns, looksLikeKey, placeIn, type Profile, type ProfileLimits } from './profile.ts'
import type { SideRule } from './rule.ts'
import { pointsTo } from './words.ts'

/** Where a column can lead: a table with its key, in one source. */
export interface Target { profile: Profile; key: readonly string[]; /** The sources that have a part of this thing. */ sources: ReadonlySet<string> }
export interface LinkEnd { source: string; table: TableDescription; columns: string[]; rule: SideRule }
export interface LinkProposal {
  from: LinkEnd
  to: LinkEnd
  sure: number
  /** Of the different values on the side of `from`, so many are a key there. */
  share: number
  against: Extract<Against, { sign: 'by_chance' | 'few_keys' | 'many_alone' | 'only_a_part' }>[]
  meeting: Extract<Meeting, { ok: true }>
}

const LEAST_SHARE = 0.5
const MUCH_BY_CHANCE = 0.3
const FEW = 20
/** Columns that are tried for each two sources. */
const MOST_LINKS = 60

export async function linksAcross(profiles: readonly Profile[], targets: readonly Target[], { atOnce, until }: Pick<ProfileLimits, 'atOnce' | 'until'>): Promise<LinkProposal[]> {
  const [main, others] = [Map.groupBy(targets, ({ profile }) => profile.about.things[0] ?? -1), Map.groupBy(targets, ({ profile }) => profile.about.things[1] ?? -1)]
  const tries = profiles.flatMap((from) => {
    const inside = new Set(from.table.foreignKeys.flatMap(({ columns }) => columns))
    const own = new Set((from.source.links ?? []).filter((link) => placeOf(link.from) === placeOf(from.table)).flatMap((link) => link.from.columns))
    return from.table.columns.filter((column) => looksLikeKey(column) && !inside.has(column.name) && !own.has(column.name) && from.table.primaryKey?.join() !== column.name).flatMap((column) => {
      const groups = pointsTo(column.name)
      // a table about the same thing has its own key there
      return groups.some((group) => from.about.things[0] === group) ? [] : groups.flatMap((group) => [...(main.get(group) ?? []), ...(others.get(group) ?? [])].filter(({ sources }) => !sources.has(from.source.name)).slice(0, 1)).map((target) => ({ from, column: column.name, target }))
    })
  }).sort((a, b) => b.from.namedBy - a.from.namedBy || (b.from.table.rows.count ?? 0) - (a.from.table.rows.count ?? 0)).slice(0, MOST_LINKS)

  const found: LinkProposal[] = []
  await inTurns(tries, atOnce, async ({ from, column, target: { profile: to, key } }) => {
    if (until() || columnOf(from.table, column) === undefined) return
    const meeting = await findKeyRule({ ...placeIn(to.source, to.table, key), source: to.source.name, ask: to.source.ask }, { ...placeIn(from.source, from.table, [column]), source: from.source.name, ask: from.source.ask })
    if (!meeting.ok) return
    const { other, lead } = meeting.proof
    const share = other.looked === 0 ? 0 : (other.one + other.several) / other.looked
    const against: LinkProposal['against'] = [
      ...(meeting.byChance >= MUCH_BY_CHANCE ? [{ sign: 'by_chance' as const, share: meeting.byChance }] : []), ...(other.one + other.several < FEW ? [{ sign: 'few_keys' as const, keys: other.one + other.several }] : []),
      ...(share < 0.8 ? [{ sign: 'many_alone' as const, share: 1 - share }] : []), ...(lead.partOf === undefined ? [] : [{ sign: 'only_a_part' as const, side: 'right' as const }]),
    ]
    if (share < LEAST_SHARE) return
    const weight = 0.4 + 3.2 * Math.max(0, share - meeting.byChance) - (meeting.byChance >= MUCH_BY_CHANCE ? 0.8 * meeting.byChance : 0) - (against.some(({ sign }) => sign === 'few_keys') ? 1 : 0) - (share < 0.8 ? 0.8 : 0)
    const sure = Math.round(100 * Math.min(to.about.notReal === null ? 1 : WITH_A_WARNING, 1 / (1 + Math.exp(-weight)))) / 100
    if (sure >= LEAST_SURE) found.push({ from: { source: from.source.name, table: from.table, columns: [column], rule: meeting.other }, to: { source: to.source.name, table: to.table, columns: [...key], rule: meeting.lead }, sure, share, against, meeting })
  })
  const nameOf = ({ from }: LinkProposal) => `${from.source}\0${placeOf(from.table)}\0${from.columns.join()}`
  const targetOf = ({ to }: LinkProposal) => `${to.source}\0${placeOf(to.table)}`
  // a column leads to one thing: of several that it could name, the one in which most of its values are
  const seen = new Set<string>()
  return found.sort((a, b) => b.sure - a.sure || b.share - a.share || (`${nameOf(a)}${targetOf(a)}` < `${nameOf(b)}${targetOf(b)}` ? -1 : 1)).filter((link) => !seen.has(nameOf(link)) && seen.add(nameOf(link)))
}
