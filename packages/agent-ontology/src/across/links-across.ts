/**
 * Columns of one source that hold the key of a thing which only another source has: the tickets name a customer, and the customers are in the CRM. A source that has a table of
 * these things itself needs no such link: its own one leads there. When its own links were looked for and a column has none, the numbers in it may still be those of the other source: a
 * CRM with a table of its own orders keeps with each call the number of an order in the ERP.
 */
import { canonicalText } from '../entry/canonical.ts'
import { columnOf, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { sameName } from '../from-sql/names.ts'
import { LEAST_SURE, WITH_A_WARNING, type Against } from './judge.ts'
import type { Meeting } from './meet.ts'
import { findKeyRule } from './meet.ts'
import { holdsShortWords, inTurns, looksLikeKey, placeIn, type Profile, type ProfileLimits, type Source } from './profile.ts'
import type { SideRule } from './rule.ts'
import type { ModelSays } from './with-model.ts'
import { isCalled, pointsTo } from './words.ts'

/** Where a column can lead: a table with its key, in one source. */
export interface Target {
  profile: Profile
  key: readonly string[]
  /** How its key becomes the common one, where a thing says it already. Each link to it goes by this rule. */
  rule?: SideRule
  /** The sources that have a part of this thing. */
  sources: ReadonlySet<string>
  /** Other sources with a table that is called so. */
  named?: ReadonlySet<string>
  /** How the company calls it, where no list of words knows it. */
  called?: readonly (readonly string[])[]
  /** Tables that hold this thing in several rows each, one for each time in which something about it was valid. No link inside of their source can end at one of them. */
  histories?: readonly { source: string; table: TableDescription; column: string }[]
}
export interface LinkEnd { source: string; table: TableDescription; columns: string[]; rule: SideRule }
export interface LinkProposal {
  from: LinkEnd
  to: LinkEnd
  sure: number
  /** Of the different values on the side of `from`, so many are a key there. */
  share: number
  against: Extract<Against, { sign: 'by_chance' | 'few_keys' | 'many_alone' | 'only_a_part' | 'model_says_no' | 'model_not_sure' }>[]
  meeting: Extract<Meeting, { ok: true }>
  /** What a model said about it, when one was asked. */
  said?: ModelSays
}

const LEAST_SHARE = 0.5
const MUCH_BY_CHANCE = 0.3
const FEW = 20
/** Columns that are tried for each two sources. */
const MOST_LINKS = 60

/** Where a column of another source leads: a table with its key. `isReal` false: the name of the table says that it is a copy or a test. */
export interface LinkTarget { source: Source; table: TableDescription; key: readonly string[]; rule?: SideRule; isReal?: boolean }
const asTarget = ({ profile, key, rule }: Target): LinkTarget => ({ source: profile.source, table: profile.table, key, isReal: profile.about.notReal === null, ...(rule && { rule }) })

/** One link from some columns of a table to the key of a table in another source, tried against the values of both. Null: too few of them have a partner there. */
export async function linkAcross(from: { source: Source; table: TableDescription }, columns: readonly string[], { source, table, key, rule, isReal = true }: LinkTarget): Promise<LinkProposal | null> {
  const meeting = await findKeyRule({ ...placeIn(source, table, key), source: source.name, ask: source.ask, ...(rule ? { rule } : {}) }, { ...placeIn(from.source, from.table, columns), source: from.source.name, ask: from.source.ask })
  if (!meeting.ok) return null
  const { other, lead } = meeting.proof
  const share = other.looked === 0 ? 0 : (other.one + other.several) / other.looked
  const against: LinkProposal['against'] = [
    ...(meeting.byChance >= MUCH_BY_CHANCE ? [{ sign: 'by_chance' as const, share: meeting.byChance }] : []), ...(other.one + other.several < FEW ? [{ sign: 'few_keys' as const, keys: other.one + other.several }] : []),
    ...(share < 0.8 ? [{ sign: 'many_alone' as const, share: 1 - share }] : []), ...(lead.partOf === undefined ? [] : [{ sign: 'only_a_part' as const, side: 'right' as const }]),
  ]
  if (share < LEAST_SHARE) return null
  const weight = 0.4 + 3.2 * Math.max(0, share - meeting.byChance) - (meeting.byChance >= MUCH_BY_CHANCE ? 0.8 * meeting.byChance : 0) - (against.some(({ sign }) => sign === 'few_keys') ? 1 : 0) - (share < 0.8 ? 0.8 : 0)
  const sure = Math.round(100 * Math.min(isReal ? 1 : WITH_A_WARNING, 1 / (1 + Math.exp(-weight)))) / 100
  return sure < LEAST_SURE ? null : { from: { source: from.source.name, table: from.table, columns: [...columns], rule: meeting.other }, to: { source: source.name, table, columns: [...key], rule: meeting.lead }, sure, share, against, meeting }
}

export async function linksAcross(profiles: readonly Profile[], targets: readonly Target[], { atOnce, until, counted = { links: 0 } }: Pick<ProfileLimits, 'atOnce' | 'until'> & { /** Columns that were tried. */ counted?: { links: number } }): Promise<LinkProposal[]> {
  const [main, others] = [Map.groupBy(targets, ({ profile }) => profile.about.things[0] ?? -1), Map.groupBy(targets, ({ profile }) => profile.about.things[1] ?? -1)]
  const called = targets.filter((target) => target.called !== undefined)
  const histories = targets.flatMap((target) => (target.histories ?? []).map((one) => ({ ...one, target })))
  /** The accounts of a partner who has a row for each of their addresses: the key is no key there, and it is one of the thing. */
  const behindHistory = (from: Profile) => from.table.columns.flatMap((column) => {
    const found = histories.find(({ source, table, column: key }) => source === from.source.name && placeOf(table) !== placeOf(from.table) && sameName(column.name, key) && columnOf(table, key)!.kind === column.kind)
    return found && !histories.some(({ source, table }) => source === from.source.name && placeOf(table) === placeOf(from.table)) ? [{ from, column, target: found.target, isNamed: false }] : []
  })
  const tries = profiles.flatMap((from) => {
    const behind = behindHistory(from)
    const inside = new Set(from.table.foreignKeys.flatMap(({ columns }) => columns))
    const isOpen = ({ sources, named }: Target) => !sources.has(from.source.name) && (from.source.links !== undefined || !named?.has(from.source.name))
    const own = new Set((from.source.links ?? []).filter((link) => placeOf(link.from) === placeOf(from.table)).flatMap((link) => link.from.columns))
    return [...behind, ...from.table.columns.filter((column) => !behind.some((one) => one.column === column) && (looksLikeKey(column) || holdsShortWords(column)) && !inside.has(column.name) && !own.has(column.name) && from.table.primaryKey?.join() !== column.name).flatMap((column) => {
      const groups = pointsTo(column.name)
      const known = groups.flatMap((group) => [...(main.get(group) ?? []), ...(others.get(group) ?? [])].filter(isOpen).slice(0, 1))
      // a table about the same thing has its own key there
      const leads = groups.length > 0 ? (groups.some((group) => from.about.things[0] === group) ? [] : known) : called.filter((target) => isCalled(column.name, target.called!) && isOpen(target)).slice(0, 1)
      return leads.map((target) => ({ from, column, target, isNamed: target.named?.has(from.source.name) ?? false }))
    })]
  }).sort((a, b) => Number(a.isNamed) - Number(b.isNamed) || Number(a.target.called !== undefined) - Number(b.target.called !== undefined) || Number(looksLikeKey(b.column)) - Number(looksLikeKey(a.column))
    || b.from.namedBy - a.from.namedBy || (b.from.table.rows.count ?? 0) - (a.from.table.rows.count ?? 0)).slice(0, MOST_LINKS)

  const found = new Map<LinkProposal, { from: Profile; target: Target }>()
  await inTurns(tries, atOnce, async ({ from, column, target }) => {
    if (until() || columnOf(from.table, column.name) === undefined) return
    counted.links++
    const link = await linkAcross(from, [column.name], asTarget(target))
    if (link) found.set(link, { from, target })
  })
  const nameOf = ({ from }: LinkProposal) => `${from.source}\0${placeOf(from.table)}\0${from.columns.join()}`
  const targetOf = ({ to }: LinkProposal) => `${to.source}\0${placeOf(to.table)}`
  // a column leads to one thing: of several that it could name, the one in which most of its values are
  const seen = new Set<string>()
  const chosen = [...found.keys()].sort((a, b) => b.sure - a.sure || b.share - a.share || (`${nameOf(a)}${targetOf(a)}` < `${nameOf(b)}${targetOf(b)}` ? -1 : 1)).filter((link) => !seen.has(nameOf(link)) && seen.add(nameOf(link)))
  // a thing has one rule for its key: that of the surest link to it. The others have to reach the same common key
  const rules = new Map<string, SideRule>()
  const same = new Map<LinkProposal, LinkProposal | null>()
  for (const link of chosen) if (!rules.has(targetOf(link))) rules.set(targetOf(link), link.to.rule)
  await inTurns(chosen.filter((link) => canonicalText(link.to.rule) !== canonicalText(rules.get(targetOf(link)))), atOnce, async (link) => {
    const { from, target } = found.get(link)!
    same.set(link, until() ? null : await linkAcross(from, link.from.columns, { ...asTarget(target), rule: rules.get(targetOf(link))! }))
  })
  return chosen.flatMap((link) => (same.has(link) ? same.get(link) ?? [] : link))
}
