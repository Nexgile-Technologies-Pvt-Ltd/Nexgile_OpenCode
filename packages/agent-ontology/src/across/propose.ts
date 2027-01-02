/**
 * Proposes which tables of several sources hold the same things: the accounts of the CRM and the customers of the ERP. Programs find the candidates, try their keys, and put some
 * rows with the same key beside each other. No model is asked here, and none is needed.
 *
 * A proposal is a proposal: a person decides. It says how sure it is, why, and what speaks against it. Only names of tables and columns, counts and days come out of here.
 */
import { columnOf, ConnectionLost, placeOf, type TableDescription } from '../from-sql/describe.ts'
import { holdsDay } from '../from-sql/written-days.ts'
import { heard } from './heard.ts'
import { judge, leftAloneSince, namesAnother, LEAST_SURE, WITH_A_WARNING, type Against, type Evidence, type Judged, type MetKeys, type Newest } from './judge.ts'
import { MOST_KEYS_AT_ONCE } from './keys.ts'
import { linksAcross, type LinkProposal, type Target } from './links-across.ts'
import { findKeyRule, findKeyRules, type KeyEnd } from './meet.ts'
import { keysToTry, pairsByKeys, pairsByName, type Pair } from './pairs.ts'
import { inTurns, lookAtKeys, placeIn, tablesThatCount, type KeyColumn, type NotLooked, type Profile, type Source } from './profile.ts'
import { pairsByRows } from './rows-alike.ts'
import { columnsToCompare, compareRows, type FieldPair, type SameRows } from './same-rows.ts'
import type { ModelRun, ModelSays } from './with-model.ts'
import { calledBy, fieldOf, nameOfThing, sameField } from './words.ts'

export interface ProposeLimits {
  /** Tables of one source whose keys are looked at. The names of all of them are read. */
  tables?: number
  /** Pairs of tables whose keys are compared, for each two sources. */
  pairs?: number
  /** Questions to one source at the same time. */
  atOnce?: number
  /** Milliseconds after which nothing new is asked. What was found until then is the result. */
  time?: number
}
const LIMITS: Required<ProposeLimits> = { tables: 300, pairs: 150, atOnce: 4, time: 240_000 }
/** Two tables, as `accounts of CRM`. */
export interface Names { left: string; right: string }
export interface Part {
  source: string
  table: TableDescription
  key: string[]
  /** How its key becomes the common one. */
  rule: MetKeys['lead']
  /** How its keys meet those of the leading part: counts and made-up examples. Absent for the leading part. */
  met?: Pick<MetKeys, 'proof' | 'byChance' | 'examples' | 'split'>
  /** What speaks for it and against it, and which two tables are its left and its right one. */
  judged?: Judged
  sides?: Names
  /** What a model said about it, when one was asked. */
  said?: ModelSays
}
/** One thing that several sources know, each with a part. The first part leads. */
export interface ThingProposal {
  name: string
  /** As a model calls it, in the language of the company. */
  title?: string
  parts: Part[]
  /** Why the first part leads. */
  leads: LeadReason[]
  fields: SameField[]
  /** As sure as its weakest part. */
  sure: number
  /** Tables that look the same and were left out, because their source has a better one. */
  beside: Beside[]
}
export type LeadReason = { sign: 'named_by'; tables: number } | { sign: 'most_keys' } | { sign: 'most_fields' } | { sign: 'looked_after' } | { sign: 'only_order' }
/** A meaning that several parts have a column for. */
export interface SameField {
  name: string
  columns: { source: string; column: string; /** Beside the leading part: rows with a value on both sides, how many of them say the same (and of these, how many only nearly), and whether each word stands for another one. */ rows?: number; same?: number; nearly?: number; how?: FieldPair['how'] }[]
}
export interface Beside { source: string; table: TableDescription; judged: Judged; instead: string }
/** Two tables that were tried and are not proposed. */
export interface NotTheSame { left: { source: string; table: string }; right: { source: string; table: string }; judged: Judged }
export interface Proposals {
  things: ThingProposal[]
  /** Columns that lead to a thing of another source. */
  links: LinkProposal[]
  not: NotTheSame[]
  notLooked: NotLooked[]
  /** Tables about which a source gave no answer in time, or was away: what they have in common with the other sources is not known, and nobody can take it for "nothing". */
  unheard: { source: string; table: string }[]
  /** What a model had to do with it. Absent: none was asked. */
  model?: ModelRun
  /** What was done for it. */
  tried: { tables: number; looked: number; pairs: number; /** Columns that were tried as links to another source. */ links: number; questions: number; milliseconds: number; inTime: boolean }
}

export async function proposeThings(sources: readonly Source[], { today, now = () => performance.now(), ...given }: ProposeLimits & { /** Year-month-day */ today: string; now?: () => number }): Promise<Proposals> {
  const limits = { ...LIMITS, ...given }
  const began = now()
  const until = () => now() - began >= limits.time
  const counted = { questions: 0, links: 0, unheard: new Map<string, { source: string; table: string }>() }
  const own = sources.map((source) => counting(source, counted))
  const all = own.map(tablesThatCount)
  const notLooked = all.flatMap(({ not }) => not)
  const places = own.map((_, at) => at)
  const twos = places.flatMap((left) => places.slice(left + 1).map((right) => [left, right] as const))

  const byName = twos.map(([left, right]) => pairsByName(all[left]!.profiles, all[right]!.profiles))
  const looked = own.map((_, at) => chosen(all[at]!.profiles, twos.flatMap(([left, right], two) => (left === at || right === at ? [byName[two]!.map((pair) => (left === at ? pair.left : pair.right))] : [])), limits.tables))
  for (const [at, { profiles }] of all.entries()) for (const profile of profiles) if (!looked[at]!.has(profile)) notLooked.push({ source: profile.source.name, table: placeOf(profile.table), why: 'too_many' })
  for (const one of (await Promise.all(looked.map((profiles) => lookAtKeys([...profiles], { atOnce: limits.atOnce, until })))).flat()) {
    notLooked.push(one)
    // the time was over before anybody asked
    if (one.why === 'too_many') counted.unheard.set(JSON.stringify([one.source, one.table, 'time']), { source: one.source, table: one.table })
  }

  const pairs = (await Promise.all(twos.map(async ([left, right], two) => {
    const named = byName[two]!.filter((pair) => looked[left]!.has(pair.left) && looked[right]!.has(pair.right) && pair.left.keys.length > 0 && pair.right.keys.length > 0)
    const [mine, theirs] = [[...looked[left]!].filter(({ keys }) => keys.length > 0), [...looked[right]!].filter(({ keys }) => keys.length > 0)]
    const alike = await pairsByRows(mine, theirs, named, { atOnce: limits.atOnce, until })
    const keyed = pairsByKeys(mine, theirs, [...named, ...alike])
    return [...named.slice(0, Math.ceil(0.8 * limits.pairs)), ...alike, ...keyed].slice(0, limits.pairs)
  }))).flat()
  const days = new Map<Profile, Promise<Newest>>()
  const newestOf = (profile: Profile): Promise<Newest> => { const known = days.get(profile) ?? newestDay(profile, today); days.set(profile, known); return known }
  const results: { evidence: Evidence; judged: Judged }[] = []
  await inTurns(pairs, limits.atOnce, async (pair) => {
    if (until()) { for (const { source, table } of [pair.left, pair.right]) isUnheard(counted, source.name, table, 'time'); return }
    const evidence = await lookAt(pair, newestOf)
    if (evidence) results.push({ evidence, judged: judge(evidence) })
  })
  tellDoubts(results)
  // the same answer each time, whichever question was quicker
  const order = new Map(pairs.map((pair, at) => [pair, at]))
  const worth = new Map(results.map((result) => [result, worthOf(result)]))
  results.sort((a, b) => worth.get(b)! - worth.get(a)! || order.get(a.evidence.pair)! - order.get(b.evidence.pair)!)

  const { groups, beside } = grouped(results.filter(({ judged }) => judged.sure >= LEAST_SURE))
  const copies = givenUp(groups)
  const things: ThingProposal[] = []
  for (const group of groups) things.push(await thingOf(group, beside.filter(({ thing }) => thing === group).map(({ beside: one }) => one), newestOf))
  const links = await linksAcross(all.flatMap(({ profiles }) => profiles), targetsFor(groups, things, looked.flatMap((some) => [...some]), new Set(beside.map(({ beside: one }) => one.table))), { atOnce: limits.atOnce, until, counted })
  const not = [...copies, ...results.filter(({ judged }) => judged.sure < LEAST_SURE)].map(({ evidence: { pair: { left, right } }, judged }) => ({ left: sideOf(left), right: sideOf(right), judged }))
  return {
    things: things.sort((a, b) => b.sure - a.sure), links, not, notLooked, unheard: tablesOf(counted),
    tried: { tables: all.reduce((sum, { profiles, not: none }) => sum + profiles.length + none.length, 0), looked: looked.reduce((sum, { size }) => sum + size, 0), pairs: results.length, links: counted.links, questions: counted.questions, milliseconds: Math.round(now() - began), inTime: !until() },
  }
}
/** Where a column of another source can lead: to the leading part of a thing, and to a table that only one source has. */
function targetsFor(groups: readonly Group[], things: readonly ThingProposal[], looked: readonly Profile[], beside: ReadonlySet<TableDescription>): Target[] {
  const inThings = new Set(groups.flatMap((group) => [...group.keys()]))
  const leading = things.flatMap(({ parts }): Target[] => {
    const [{ source, table, key, rule }] = parts as [Part]
    const profile = looked.find((one) => one.table === table && one.source.name === source)
    const histories = parts.flatMap((part) => { const [column, ...more] = part.key; return column !== undefined && more.length === 0 && isHistory(part.table, column) ? [{ source: part.source, table: part.table, column }] : [] })
    return profile ? [{ profile, key, rule, sources: new Set(parts.map((part) => part.source)), ...(histories.length > 0 && { histories }) }] : []
  })
  const alone = looked.filter((profile) => !inThings.has(profile) && !beside.has(profile.table) && profile.keys.length > 0 && (profile.about.things.length > 0 || calledBy(profile.about, profile.keys[0]!.place.columns).length > 0) && profile.about.parts.length === 0 && profile.about.notReal === null && profile.belongsTo === null)
    .sort((a, b) => b.namedBy - a.namedBy || (b.table.rows.count ?? 0) - (a.table.rows.count ?? 0)).map((profile): Target => ({ profile, key: profile.keys[0]!.place.columns, sources: new Set([profile.source.name]) }))
  const all = [...leading, ...alone].map((target): Target => { const called = calledBy(target.profile.about, target.key); return called.length > 0 ? { ...target, called } : target })
  const nameOf = ({ profile, called }: Target) => profile.about.things[0] ?? called?.[0]!.join(' ') ?? -1
  const has = Map.groupBy(all, nameOf)
  return all.map((target) => ({ ...target, named: new Set(has.get(nameOf(target))!.flatMap(({ sources }) => [...sources])) }))
}
/** A row for each time in which something about one of them was valid: the number and the first day are the key together. */
function isHistory({ primaryKey, columns }: TableDescription, column: string): boolean {
  const others = primaryKey?.filter((name) => name !== column) ?? []
  return others.length === 1 && primaryKey!.includes(column) && columns.some((one) => one.name === others[0] && holdsDay(one))
}
const sideOf = ({ source, table }: Profile) => ({ source: source.name, table: placeOf(table) })
/**
 * Which pairs come first when a source has several tables for the same thing. They are all sure then, a copy as much as the real one. So it counts which table the others name, which
 * has most of the things, and which says most about them.
 */
function worthOf({ evidence: { pair: { left, right }, meeting: { proof }, rows }, judged: { sure } }: Result): number {
  const met = ({ one, several, looked }: typeof proof.lead) => (looked === 0 ? 0 : (one + several) / looked)
  return 4 * sure + 0.5 * Math.min(3, left.namedBy + right.namedBy) + met(proof.lead) + met(proof.other) + 0.1 * (rows?.fields.length ?? 0) + 0.02 * (left.table.columns.length + right.table.columns.length)
}

/**
 * Counts the questions, and asks none of them twice: an order number is tried against the customers, the invoices and the tickets, and its table has a million rows. The answers stay until this
 * search ends. Of those with many keys only the last ones do.
 */
function counting(source: Source, counted: Counted): Source {
  const kept = new WeakMap<TableDescription, Map<string, Promise<{ ok: boolean }>>>()
  const many: { of: Map<string, Promise<{ ok: boolean }>>; name: string }[] = []
  const once = <R extends { ok: boolean }>(what: string, table: TableDescription, rest: unknown, ask: () => Promise<R>): Promise<R> => {
    const [of, name] = [kept.get(table) ?? new Map<string, Promise<{ ok: boolean }>>(), JSON.stringify([what, rest])]
    kept.set(table, of)
    const known = of.get(name)
    if (known) return known as Promise<R>
    counted.questions++
    const answer = heardOf(table, name, ask())
    of.set(name, answer)
    // a source that was away a moment ago may be back
    const forget = () => void (of.get(name) === answer && of.delete(name))
    answer.then(({ ok }) => ok || forget(), forget)
    if (what === 'keys') { many.push({ of, name }); if (many.length > MOST_KEPT) { const oldest = many.shift()!; oldest.of.delete(oldest.name) } }
    return answer
  }
  /** Whether the source answered. When it does so the next time, nothing is missing. */
  const heardOf = <R extends { ok: boolean }>(table: TableDescription, name: string, answer: Promise<R>): Promise<R> => {
    answer.then((said) => { if (said.ok) counted.unheard.delete(keyIn(source.name, table, name)); else if ((said as { why?: unknown }).why === 'too_slow') isUnheard(counted, source.name, table, name) },
      (error: unknown) => { if (error instanceof ConnectionLost) isUnheard(counted, source.name, table, name) })
    return answer
  }
  const { ask } = source
  return {
    ...source,
    ask: {
      ...ask,
      count: ({ table, ...at }) => once('count', table, at, () => ask.count({ table, ...at })), look: ({ table, ...at }, most) => once('look', table, [at, most], () => ask.look({ table, ...at }, most)),
      keys: ({ table, ...at }, most, ends) => once('keys', table, [at, most, ends], () => ask.keys({ table, ...at }, most, ends)), joined: ({ table, ...at }, rule) => once('joined', table, [at, rule], () => ask.joined({ table, ...at }, rule)),
      newest: (table, columns, today) => once('newest', table, [columns, today], () => ask.newest(table, columns, today)), rows: (at, ...given) => { counted.questions++; return heardOf(at.table, `rows ${at.columns.join(' ')}`, ask.rows(at, ...given)) },
    },
  }
}
/** Lists of up to 10,000 keys that are kept for the next question. */
const MOST_KEPT = 40
interface Counted { questions: number; /** What a source did not answer, by the question. */ unheard: Map<string, { source: string; table: string }> }
const keyIn = (source: string, table: TableDescription, question: string): string => JSON.stringify([source, placeOf(table), question])
const isUnheard = ({ unheard }: Counted, source: string, table: TableDescription, question: string): void => void unheard.set(keyIn(source, table, question), { source, table: placeOf(table) })
const tablesOf = ({ unheard }: Counted): Proposals['unheard'] => [...new Map([...unheard.values()].map((one) => [`${one.source} ${one.table}`, one])).values()].sort((a, b) => (`${a.source} ${a.table}` < `${b.source} ${b.table}` ? -1 : 1))

/** The tables of a source whose keys are looked at: first those that a name speaks for, in turns for each other source, then the ones that others name. */
function chosen(profiles: readonly Profile[], likely: readonly (readonly Profile[])[], most: number): Set<Profile> {
  const found = new Set<Profile>()
  for (let at = 0; found.size < most && likely.some((list) => at < list.length); at++) for (const list of likely) if (list[at] && found.size < most) found.add(list[at])
  const rest = profiles.filter((profile) => !found.has(profile)).sort((a, b) => b.namedBy - a.namedBy || (b.table.rows.count ?? 0) - (a.table.rows.count ?? 0))
  for (const profile of rest) { if (found.size >= most) break; found.add(profile) }
  return found
}

const endOf = ({ source, table }: Profile, columns: readonly string[]): KeyEnd => ({ ...placeIn(source, table, columns), source: source.name, ask: source.ask })

/** Tries the keys of two tables, and looks at rows with the same key. Null when no rule lets them meet. */
async function lookAt(pair: Pair, newestOf: NewestOf): Promise<Evidence | null> {
  let best: { evidence: Evidence; worth: number } | null = null
  for (const { left, right } of keysToTry(pair)) {
    const meeting = await findKeyRule(endOf(pair.left, left.place.columns), endOf(pair.right, right.place.columns), { common: MOST_KEYS_AT_ONCE })
    if (!meeting.ok) continue
    const rows = await rowsOf(pair, left, right, meeting)
    const evidence: Evidence = { pair, meeting, rows, newest: { left: NO_DAY, right: NO_DAY }, keys: { left: left.place.columns, right: right.place.columns } }
    const worth = judge(evidence).sure
    if (best === null || worth > best.worth) best = { evidence, worth }
    // an order number of both sides says that two rows belong to one order. Their own numbers say whether they are the same
    if (rows !== null && rows.fields.length > 0 && namesAnother(pair.left, evidence.keys.left) === null && namesAnother(pair.right, evidence.keys.right) === null) break
  }
  if (best === null) return null
  const [left, right] = await Promise.all([newestOf(pair.left), newestOf(pair.right)])
  return { ...best.evidence, newest: { left, right } }
}

async function rowsOf({ left, right }: Pair, mine: KeyColumn, theirs: KeyColumn, { common = [], lead, other }: MetKeys): Promise<SameRows | null> {
  const [columns, others] = [columnsToCompare(left.table, mine.place.columns, right.table.columns), columnsToCompare(right.table, theirs.place.columns, left.table.columns)]
  if (common.length === 0 || columns.length === 0 || others.length === 0) return null
  const [own, there] = await Promise.all([
    heard(left.source.ask.rows(whole(mine), common.map((key) => key.lead), columns)), heard(right.source.ask.rows(whole(theirs), common.map((key) => key.other), others)),
  ])
  if (!own.ok || !there.ok) return null
  return compareRows({ columns, rule: lead, rows: own.value }, { columns: others, rule: other, rows: there.value })
}
const whole = ({ place: { table, columns } }: KeyColumn) => ({ table, columns })

const NO_DAY: Newest = { row: null, change: null }
const ROWS_COME = ['created', 'day', 'invoice day']
async function newestDay({ source, table }: Profile, today: string): Promise<Newest> {
  const columnsFor = (fields: readonly string[]) => table.columns.filter(({ name, kind, written, notAsked }) => !notAsked && (kind === 'moment' || holdsDay({ kind, ...(written && { written }) })) && fields.some((field) => sameField(name, field) === 1)).map(({ name }) => name).slice(0, 3)
  const [come, change] = [columnsFor(ROWS_COME), columnsFor(['changed'])]
  if (come.length + change.length === 0) return NO_DAY
  const days = await heard(source.ask.newest(table, [...come, ...change], today))
  if (!days.ok) return NO_DAY
  const newest = (some: readonly (string | null)[]) => some.reduce((last, day) => (day !== null && (last === null || day > last) ? day : last), null)
  return { row: newest(days.value.slice(0, come.length)), change: newest(days.value.slice(come.length)) }
}

type NewestOf = (profile: Profile) => Promise<Newest>
type Result = { evidence: Evidence; judged: Judged }
type Group = Map<Profile, Result | null>
/** What speaks against a table itself, and not against one of its pairs: then it counts for each of them. A view that shows the customers of the ERP is no table of customers for the shop either. */
const OF_THE_TABLE: ReadonlySet<Against['sign']> = new Set(['name_warns', 'not_looked_after', 'maybe_a_view_of_it', 'belongs_to'])
function tellDoubts(results: readonly Result[]): void {
  const doubts = new Map<Profile, Map<string, Against>>()
  const sidesOf = ({ evidence: { pair } }: Result) => [['left', pair.left], ['right', pair.right]] as const
  for (const result of results) for (const [side, profile] of sidesOf(result)) for (const one of result.judged.against) if (OF_THE_TABLE.has(one.sign) && 'side' in one && one.side === side) doubts.set(profile, (doubts.get(profile) ?? new Map<string, Against>()).set(one.sign, one))
  for (const result of results) {
    const more = sidesOf(result).flatMap(([side, profile]) => [...(doubts.get(profile)?.values() ?? [])].filter(({ sign }) => !result.judged.against.some((one) => one.sign === sign && 'side' in one && one.side === side)).map((one) => ({ ...one, side }) as Against))
    if (more.length > 0) result.judged = { ...result.judged, sure: Math.min(result.judged.sure, WITH_A_WARNING), against: [...result.judged.against, ...more] }
  }
}

/** The best that was said of this table. */
const judgedFor = (results: readonly Result[], profile: Profile): Judged => results.find(({ evidence: { pair } }) => pair.left === profile || pair.right === profile)!.judged
/** Everything that holds this table in its thing comes with a warning. */
const warned = (group: Group, profile: Profile): boolean => [...group.values()].filter((result): result is Result => result !== null && (result.evidence.pair.left === profile || result.evidence.pair.right === profile)).every(({ judged }) => judged.sure <= WITH_A_WARNING)

/** Puts the pairs together to things: each table in one of them, and of each source one table, the one that fits best. */
function grouped(results: readonly Result[]): { groups: Group[]; beside: { thing: Group; beside: Beside }[] } {
  const [groups, beside, groupOf] = [[] as Group[], [] as { thing: Group; beside: Beside }[], new Map<Profile, Group>()]
  const out = new Set<Profile>()
  for (const result of results) {
    const { left, right } = result.evidence.pair
    if (out.has(left) || out.has(right)) continue
    const [one, two] = [groupOf.get(left), groupOf.get(right)]
    if (one && two) {
      if (one === two) continue
      const there = (group: Group, source: Source) => [...group.keys()].find((profile) => profile.source === source)
      if (![...one.keys()].some(({ source }) => there(two, source))) {
        for (const [profile, why] of two) { one.set(profile, why); groupOf.set(profile, one) }
        if (one.get(right) === null) one.set(right, result)
        groups.splice(groups.indexOf(two), 1)
        continue
      }
      // both have a table of one source. Two tables that were put together are left apart when this one belongs to the first thing just as well
      const moves = two.size === 2 && !there(one, right.source) ? right : null
      const stays = moves && [...two.keys()].find((profile) => profile !== moves)
      if (!moves || !stays || result.judged.sure < SURE_ENOUGH) continue
      one.set(moves, result)
      groupOf.set(moves, one).delete(stays)
      groups.splice(groups.indexOf(two), 1)
      out.add(stays)
      beside.push({ thing: one, beside: { source: stays.source.name, table: stays.table, judged: [...two.values()].find((why) => why !== null)!.judged, instead: placeOf(there(one, stays.source)?.table ?? moves.table) } })
    } else if (one || two) {
      const [group, next] = one ? [one, right] : [two!, left]
      const same = [...group.keys()].find(({ source }) => source === next.source)
      // a view or an old copy came first, because each of its rows fits: the real table takes its place
      if (same && result.judged.sure >= SURE_ENOUGH && warned(group, same)) {
        group.delete(same)
        groupOf.delete(same)
        out.add(same)
        beside.push({ thing: group, beside: { source: same.source.name, table: same.table, judged: judgedFor(results, same), instead: placeOf(next.table) } })
        group.set(next, result)
        groupOf.set(next, group)
        continue
      }
      if (same) { out.add(next); beside.push({ thing: group, beside: { source: next.source.name, table: next.table, judged: result.judged, instead: placeOf(same.table) } }); continue }
      group.set(next, result)
      groupOf.set(next, group)
    } else {
      const group: Group = new Map([[left, null], [right, result]])
      groups.push(group)
      groupOf.set(left, group).set(right, group)
    }
  }
  // an old copy on the one side and an old copy on the other one fit well together, and both belong beside the thing that they are copies of
  for (const group of groups.filter((one) => [...one.values()].every((result) => result === null || result.judged.sure <= WITH_A_WARNING))) {
    const link = results.find(({ evidence: { pair: { left, right } } }) => { const [one, two] = [groupOf.get(left), groupOf.get(right)]; return one !== undefined && two !== undefined && one !== two && (one === group || two === group) })
    if (!link) continue
    const { left, right } = link.evidence.pair
    const real = groupOf.get(left) === group ? groupOf.get(right)! : groupOf.get(left)!
    for (const profile of group.keys()) {
      const same = [...real.keys()].find(({ source }) => source === profile.source)
      beside.push({ thing: real, beside: { source: profile.source.name, table: profile.table, judged: link.judged, instead: placeOf((same ?? [...real.keys()][0]!).table) } })
      groupOf.delete(profile)
    }
    groups.splice(groups.indexOf(group), 1)
  }
  return { groups, beside }
}
const SURE_ENOUGH = 0.8

/**
 * A table whose name says "export" or "old" and in which nothing has changed since the other side went on is a copy that somebody left behind. One of the two signs is a warning, and both together
 * are an answer: it is no part of a thing, and stands among those that were compared. Takes them out of the groups.
 */
function givenUp(groups: Group[]): Result[] {
  const gone: Result[] = []
  for (const group of [...groups]) {
    for (const [profile, result] of [...group]) {
      const why = result ?? [...group.values()].find((one) => one !== null)
      const signs = why && why.judged.against.filter((one) => 'side' in one && why.evidence.pair[one.side] === profile).map(({ sign }) => sign)
      if (!signs?.includes('name_warns') || !signs.includes('not_looked_after')) continue
      group.delete(profile)
      if (!gone.includes(why!)) gone.push(why!)
    }
    if (group.size < 2) groups.splice(groups.indexOf(group), 1)
  }
  return gone
}

/** Which part leads: the one that its source builds on, that has the most of the things, and that somebody looks after. */
async function leadingOf(group: Group, newestOf: NewestOf): Promise<{ lead: Profile; leads: LeadReason[] }> {
  const parts = await Promise.all([...group.keys()].map(async (profile) => ({ profile, newest: await newestOf(profile), keys: Math.max(0, ...profile.keys.map(({ count }) => count.keys)), fields: profile.table.columns.filter(({ name }) => fieldOf(name) !== null).length })))
  const most = (read: (part: (typeof parts)[number]) => number) => Math.max(1, ...parts.map(read))
  const [named, keys, fields] = [most(({ profile }) => profile.namedBy), most((part) => part.keys), most((part) => part.fields)]
  const isLeftAlone = ({ newest: own }: { newest: Newest }) => parts.some(({ newest: other }) => leftAloneSince(own, other) !== null)
  const worth = (part: (typeof parts)[number]) => part.profile.namedBy / named + part.keys / keys + (0.5 * part.fields) / fields - (isLeftAlone(part) ? 1 : 0) - (part.profile.about.notReal === null ? 0 : 1) - (part.profile.table.kind === 'view' ? 0.5 : 0)
  const [first, second] = parts.toSorted((a, b) => worth(b) - worth(a)) as [(typeof parts)[number], (typeof parts)[number]]
  const leads: LeadReason[] = [
    ...(first.profile.namedBy > second.profile.namedBy ? [{ sign: 'named_by' as const, tables: first.profile.namedBy }] : []),
    ...(first.keys > second.keys ? [{ sign: 'most_keys' as const }] : []), ...(first.fields > second.fields ? [{ sign: 'most_fields' as const }] : []), ...(isLeftAlone(second) ? [{ sign: 'looked_after' as const }] : []),
  ]
  return { lead: first.profile, leads: leads.length > 0 ? leads : [{ sign: 'only_order' }] }
}

async function thingOf(group: Group, beside: Beside[], newestOf: NewestOf): Promise<ThingProposal> {
  const { lead, leads } = await leadingOf(group, newestOf)
  const evidence = new Map<Profile, Result>()
  for (const result of group.values()) if (result) for (const [one, two] of [[result.evidence.pair.left, result.evidence.pair.right], [result.evidence.pair.right, result.evidence.pair.left]] as const) if (one === lead) evidence.set(two, result)
  const others = [...group.keys()].filter((profile) => profile !== lead)
  for (const profile of others) {
    if (evidence.has(profile)) continue
    // it was only compared with another part so far
    const found = await lookAt({ left: lead, right: profile, names: 1, columns: 0 }, newestOf)
    if (found) evidence.set(profile, { evidence: found, judged: judge(found) })
  }
  const parts = others.filter((profile) => evidence.has(profile)).map((profile) => seenFrom(lead, profile, evidence.get(profile)!))
  // one key of the leading part, by one rule, for all the others: the one by which most of them meet it
  const by = Map.groupBy(parts, (part) => part.key.lead.join('\0'))
  const key = [...by.values()].reduce((best, some) => (some.length > best.length || (some.length === best.length && some[0]!.judged.sure > best[0]!.judged.sure) ? some : best))[0]!.key.lead
  const same: Seen[] = []
  for (const part of parts) {
    if (part.key.lead.join('\0') === key.join('\0')) { same.push(part); continue }
    const onlyThis: Profile = { ...lead, keys: lead.keys.filter(({ place }) => place.columns.join('\0') === key.join('\0')) }
    const found = await lookAt({ left: onlyThis, right: part.profile, names: part.result.evidence.pair.names, columns: part.result.evidence.pair.columns }, newestOf)
    const judged = found && judge(found)
    if (judged && judged.sure >= LEAST_SURE) same.push(seenFrom(onlyThis, part.profile, { evidence: found, judged })); else beside.push({ source: part.profile.source.name, table: part.profile.table, judged: part.judged, instead: placeOf(lead.table) })
  }
  const meetings = parts.length === 1 ? null : await findKeyRules(endOf(lead, key), same.map(({ profile, key: { other } }) => endOf(profile, other)))
  const withRule = meetings === null ? same.map((part) => ({ part, lead: part.rule.lead, other: part.rule.other })) : same.flatMap((part, at) => { const met = meetings[at]!; return met.ok ? [{ part, lead: met.lead, other: met.other }] : [] })
  const used = withRule.length > 0 ? withRule : same.slice(0, 1).map((part) => ({ part, lead: part.rule.lead, other: part.rule.other }))
  return {
    name: nameOfThing(lead.about) ?? used.map(({ part }) => nameOfThing(part.profile.about)).find((name) => name !== null) ?? lead.table.name,
    parts: [{ source: lead.source.name, table: lead.table, key, rule: used[0]!.lead }, ...used.map(({ part, other }) => ({ source: part.profile.source.name, table: part.profile.table, key: part.key.other, rule: other, met: metOf(part.result.evidence), judged: part.judged, sides: namesOf(part.result.evidence) }))],
    leads, fields: fieldsOf(lead, used.map(({ part }) => part)), sure: Math.min(...used.map(({ part }) => part.judged.sure)), beside,
  }
}

/** What goes out of here about two tables: no key and no mark of a row, which the search has in its hands until it ends. */
const metOf = ({ meeting: { proof, byChance, examples, split } }: Evidence): NonNullable<Part['met']> => ({ proof, byChance, examples, ...(split ? { split } : {}) })
/** As they are called in the sentences. */
const namesOf = ({ pair: { left, right } }: Evidence): Names => ({ left: `${left.table.name} of ${left.source.name}`, right: `${right.table.name} of ${right.source.name}` })

interface Seen { profile: Profile; result: Result; judged: Judged; key: { lead: string[]; other: string[] }; rule: { lead: MetKeys['lead']; other: MetKeys['lead'] }; fields: FieldPair[] }
/** A pair, with the leading part on the left. */
function seenFrom(lead: Profile, profile: Profile, result: Result): Seen {
  const { evidence: { pair, meeting, rows, keys } } = result
  const turned = pair.left !== lead
  return {
    profile, result, judged: result.judged,
    key: turned ? { lead: [...keys.right], other: [...keys.left] } : { lead: [...keys.left], other: [...keys.right] }, rule: turned ? { lead: meeting.other, other: meeting.lead } : { lead: meeting.lead, other: meeting.other },
    fields: (rows?.fields ?? []).map((field) => (turned ? { ...field, lead: field.other, other: field.lead } : field)),
  }
}

function fieldsOf(lead: Profile, parts: readonly Seen[]): SameField[] {
  const columns = [...new Set(parts.flatMap(({ fields }) => fields.map((field) => field.lead)))].filter((name) => columnOf(lead.table, name) !== undefined)
  const names = new Set<string>()
  return columns.map((column) => {
    const others = parts.flatMap(({ profile, fields }) => fields.filter((field) => field.lead === column).map(({ other, rows, same, nearly, how }) => ({ source: profile.source.name, column: other, rows, same, nearly, how })))
    const known = fieldOf(column) ?? others.map((one) => fieldOf(one.column)).find((field) => field !== null) ?? column
    const name = names.has(known) ? column : known
    names.add(name)
    return { name, columns: [{ source: lead.source.name, column }, ...others] }
  })
}
