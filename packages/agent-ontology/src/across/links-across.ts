/**
 * Columns of one source that hold the key of a thing which only another source has: the tickets name a customer, and the customers are in the CRM. A source that has a table of
 * these things itself needs no such link: its own one leads there. When its own links were looked for and a column has none, the numbers in it may still be those of the other source: a
 * CRM with a table of its own orders keeps with each call the number of an order in the ERP.
 */
import { canonicalText } from '../entry/canonical.ts'
import { columnOf, placeOf, type ColumnDescription, type TableDescription } from '../from-sql/describe.ts'
import { plainName, sameName, wordsOf } from '../from-sql/names.ts'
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
/** Columns of the same name that are tried, when their name says nothing of a thing. */
const MOST_ALIKE = 12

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

  const alike = byOneNumber(profiles, targets, (from, name) => tries.some((one) => one.from === from && one.column.name === name))

  const found = new Map<LinkProposal, { from: Profile; target: Target }>()
  await inTurns(tries, atOnce, async ({ from, column, target }) => {
    if (until() || columnOf(from.table, column.name) === undefined) return
    counted.links++
    const link = await linkAcross(from, [column.name], asTarget(target))
    if (link) found.set(link, { from, target })
  })
  await inTurns(alike, atOnce, async ({ from, column, target: { profile, sources }, at }) => {
    if (until()) return
    counted.links++
    const target: Target = { profile, sources, key: [at] }
    const link = await linkAcross(from, [column], asTarget(target))
    // a name alone says little, so nothing may speak against it
    if (link && link.against.length === 0 && link.meeting.proof.other.several === 0) found.set(link, { from, target })
  })
  const nameOf = ({ from }: LinkProposal) => `${from.source}\0${placeOf(from.table)}\0${from.columns.join()}`
  const targetOf = ({ to }: LinkProposal) => `${to.source}\0${placeOf(to.table)}\0${to.columns.join()}`
  // a column leads to one thing: of several that it could name, the one in which most of its values are
  const seen = new Set<string>()
  const chosen = [...found.keys()].sort((a, b) => b.sure - a.sure || b.share - a.share || (`${nameOf(a)}${targetOf(a)}` < `${nameOf(b)}${targetOf(b)}` ? -1 : 1)).filter((link) => !seen.has(nameOf(link)) && seen.add(nameOf(link)))
  // a number of a thing has one rule: that of the surest link to it. The others have to reach the same common key
  const rules = new Map<string, SideRule>()
  const same = new Map<LinkProposal, LinkProposal | null>()
  for (const link of chosen) if (!rules.has(targetOf(link))) rules.set(targetOf(link), link.to.rule)
  await inTurns(chosen.filter((link) => canonicalText(link.to.rule) !== canonicalText(rules.get(targetOf(link)))), atOnce, async (link) => {
    const { from, target } = found.get(link)!
    same.set(link, until() ? null : await linkAcross(from, link.from.columns, { ...asTarget(target), rule: rules.get(targetOf(link))! }))
  })
  return chosen.flatMap((link) => (same.has(link) ? same.get(link) ?? [] : link))
}

/** A number that is called the same in two systems, and whose name says of no thing where it leads. */
interface Alike { from: Profile; /** In the other table. */ column: string; target: Target; /** In the table to which it leads. */ at: string }
/** In so many tables of one source a column of this name says nothing of a thing, such as `created_by`. */
const IN_MANY = 4
/**
 * The place where a meter hangs has a number, and the contract in another system names the same one: no name leads from one table to the other, and both columns are called the same. Between two such tables
 * one way is enough: to the one that leads to fewer others, because contracts come and go at one meter. Only tables that a single source has: everything else has its own key already.
 */
function byOneNumber(profiles: readonly Profile[], targets: readonly Target[], isTried: (from: Profile, column: string) => boolean): Alike[] {
  const inside = ({ table, source }: Profile): string[][] => [...table.foreignKeys.map(({ columns }) => columns), ...(source.links ?? []).filter((link) => placeOf(link.from) === placeOf(table)).map((link) => link.from.columns)]
  const numbersOf = (profile: Profile): ColumnDescription[] => {
    const taken = new Set([...inside(profile).flat(), ...(profile.table.primaryKey ?? [])])
    return profile.table.columns.filter((column) => !taken.has(column.name) && column.aboutPerson !== true && column.choices === undefined && holdsShortWords(column) && (looksLikeKey(column) || wordsOf(column.name).length > 1) && !isTried(profile, column.name))
  }
  const all = profiles.filter(({ about }) => about.notReal === null).map((profile) => ({ profile, leads: inside(profile).length, name: `${profile.source.name}\0${placeOf(profile.table)}`, numbers: new Map(numbersOf(profile).map((column) => [`${plainName(column.name)}\0${column.kind}`, column])) }))
  const many = Map.groupBy(all.flatMap(({ profile, numbers }) => [...numbers.keys()].map((number) => `${profile.source.name}\0${number}`)), (one) => one)
  const ends = new Map(targets.filter(({ sources }) => sources.size === 1).map((target) => [target.profile, target]))
  return all.flatMap((to) => {
    const target = ends.get(to.profile)
    if (target === undefined || to.numbers.size === 0) return []
    return all.filter((from) => from.profile.source !== to.profile.source && (!ends.has(from.profile) || from.leads > to.leads || (from.leads === to.leads && from.name > to.name))).flatMap((from) => [...to.numbers].flatMap(([number, { name: at }]): Alike[] => {
      const column = from.numbers.get(number)
      return column === undefined || [from, to].some(({ profile }) => many.get(`${profile.source.name}\0${number}`)!.length >= IN_MANY) ? [] : [{ from: from.profile, column: column.name, target, at }]
    }))
  }).slice(0, MOST_ALIKE)
}
