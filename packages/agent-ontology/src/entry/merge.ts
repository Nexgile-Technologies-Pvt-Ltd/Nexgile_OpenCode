/**
 * Joins what a machine found with the map that is there.
 *
 * A find belongs to the entry that came from the same place of the same source, not to the one with the same name. What a person wrote,
 * tested in their own words or approved is never overwritten: a different find becomes a proposal beside it. The machine remembers what it
 * found last, so the same find again is no news, and a proposal that a person turned down does not come back.
 */
import type { Source, Validity } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../kinds.ts'
import { clockOf, unanswered, withClock, withPeoplesWords } from './asked.ts'
import { contentText, contentTextOrNull, textDigest } from './canonical.ts'
import { changeContent, newEntry } from './change.ts'
import { entryKey, keyOf, type Actor, type BusinessMap, type EntryContent, type EntryFields, type MapEntry, type Proposal } from './entry.ts'
import { freeId, idFrom, sameNames, takenIds } from './map.ts'
import { isOneOfMany, meaningOf, meaningsOf } from './one-of-many.ts'
import { fieldOf, type OpenPoint } from './open.ts'
import { followIds, followIdsInPoints, referencesIn, type IdOf } from './references.ts'

/**
 * One entry as a machine drafted it. Its id is a wish: the map gives it another one when it is taken, and what other finds of the same list
 * say about this id follows. So within one list, give each find of a kind an id of its own.
 */
export interface Find {
  kind: EntryKind
  content: EntryFields & { id?: string }
  /** What the machine guessed, and what only a person can answer. */
  open?: OpenPoint[]
}

/**
 * What a person says once for everything that a machine found: who answers for it, when it holds, and by which clock a day begins in the
 * tables that agents may ask. A machine cannot know any of them.
 */
export interface Standing {
  owner?: string
  valid?: Validity
  time_zone?: string
}

/** The content with what `standing` says, where it does not say it itself. The same content when nothing was missing. */
export function withStanding<Of extends EntryFields>(content: Of, { owner, valid, time_zone: clock }: Standing): Of {
  const fills: Standing = { ...(content.owner === undefined && owner !== undefined && { owner }), ...(content.valid === undefined && valid !== undefined && { valid }) }
  return withClock(Object.keys(fills).length > 0 ? { ...content, ...fills } : content, clock)
}

/** What was found, with everything that only people can say and that stands in the entry already. */
export const withKnown = (found: EntryContent, { owner, valid, ...known }: EntryContent): EntryContent => withStanding(withPeoplesWords(withKnownVariants(found, known), known), { owner, valid })
/** What the entry says when somebody takes this find. */
export const proposedContent = ({ content, whole }: Pick<Proposal, 'content' | 'whole'>, known: EntryContent): EntryContent => (whole ? content : withKnown(content, known))

/** Variants of a table are written by people: a table that was read again in a document is a new basis for the same variants. */
function withKnownVariants(found: EntryContent, { table: known }: EntryFields): EntryContent {
  const { table } = found
  return isGroup(known) && known.variants !== undefined && isGroup(table) && Array.isArray(table.rows) && table.variants === undefined ? { ...found, table: { ...table, variants: known.variants } } : found
}
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export interface MergeReport {
  added: string[]
  /** Drafts of the machine itself that nobody touched: written anew. */
  updated: string[]
  /** Beside an entry of a person, or an approved one. */
  proposed: string[]
  unchanged: string[]
  /** Found again, but a person took them out. */
  stayRemoved: string[]
  /** Finds that came twice in one list with different words. The first one counts. */
  twice: string[]
  /** Finds without a source are not taken: nobody could check them. */
  withoutSource: number
  /** For each find, in the order of the list: the entry that it belongs to now (`object/invoice`), or null when a person took that one out or the find has no source. */
  placed: (string | null)[]
  /** The same name from different places. */
  sameNames: { kind: EntryKind; name: string; ids: string[] }[]
}

/** The place where something was found: the kind of the source, which one, where in it, and for a text also the words. */
export function originOf(kind: EntryKind, content: { source?: Source | Source[] }): string | null {
  const first = Array.isArray(content.source) ? content.source[0] : content.source
  if (!first) return null
  return JSON.stringify([kind, first.kind, first.ref, first.place ?? '', first.kind === 'document' ? (first.quote ?? '') : ''])
}

type Program = Extract<Actor, { kind: 'program' }>

/**
 * What a person said about finds that come from another place than the entry with the same meaning: this find (its place in the list) is that entry (`number/turnover`). From then on
 * the entry belongs to the place of the find, so that the next one from there finds it again. An entry of another kind, or one that is not there, counts as not said.
 */
export type Onto = ReadonlyMap<number, string>

/** Where an entry is in the map that is there. */
interface Place { list: 'entries' | 'removed'; index: number }
/** What there is to know of an entry to see whether a find is this one. One that somebody took out has no content any more, only what a machine found last. */
interface Known { id: string; content?: EntryContent; lastFound?: string; origin?: string }

/** Where each find belongs, and what the map calls it. Nothing is written yet. */
interface Places {
  placed: Placed[]
  idOf: IdOf
  twice: string[]
  withoutSource: number
  /** As `MergeReport.placed`. */
  keys: (string | null)[]
}

function placesOf(existing: BusinessMap, found: readonly Find[], onto: Onto = new Map()): Places {
  const { entries, removed } = existing
  const report: Places = { placed: [], idOf: () => undefined, twice: [], withoutSource: 0, keys: [] }
  const places = new Map<string, Place>()
  /** All numbers and links of one table. */
  const among = new Map<string, Place[]>()
  const remember = (kind: EntryKind, origin: string | undefined, place: Place) => {
    if (origin === undefined) return
    if (!places.has(origin)) places.set(origin, place)
    if (kind !== 'number' && kind !== 'link') return
    const table = origin.slice(0, origin.lastIndexOf(']') + 1)
    const others = among.get(table)
    if (others) others.push(place); else among.set(table, [place])
  }
  // An entry of a person has no `origin`, but it may name the same place as its source.
  entries.forEach((entry, index) => remember(entry.kind, entry.origin ?? originOf(entry.kind, entry.content) ?? undefined, { list: 'entries', index }))
  removed.forEach((entry, index) => remember(entry.kind, entry.origin, { list: 'removed', index }))
  // what belongs to another find already is not given away
  const said = new Map<number, number>()
  if (onto.size > 0) {
    const named = new Map(entries.map((entry, index) => [keyOf(entry), index]))
    const given = new Set(found.flatMap((find) => {
      const base = originOf(find.kind, find.content) ?? ''
      return [base, apartFrom(base, find.content.id ?? idFrom(find.content.title, find.kind))].flatMap((origin) => { const place = places.get(origin); return place?.list === 'entries' ? [place.index] : [] })
    }))
    for (const [index, key] of onto) {
      const entry = named.get(key)
      const find = found[index]
      if (entry === undefined || !find || entries[entry]!.kind !== find.kind || given.has(entry)) continue
      given.add(entry)
      said.set(index, entry)
    }
  }
  const taken = new Map<EntryKind, Set<string>>()
  const takenOf = (kind: EntryKind) => {
    let ids = taken.get(kind)
    if (ids) return ids
    ids = takenIds(existing, kind)
    // a read and an action are both tools of an agent, and a policy tells tools apart by their names: the two share theirs
    const other = kind === 'read' ? 'action' : kind === 'action' ? 'read' : null
    if (other) { for (const id of takenIds(existing, other)) ids.add(id); taken.set(other, ids) }
    taken.set(kind, ids)
    return ids
  }
  const seen = new Map<string, { wish: string; text: string }>()
  const wished = found.map((find) => ({ find, wish: find.content.id ?? idFrom(find.content.title, find.kind), base: originOf(find.kind, find.content), text: newsText(find.content) }))
  const entryAt = (place: Place): Known => {
    if (place.list === 'removed') return removed[place.index]!
    const { content, lastFound, origin } = entries[place.index]!
    return { id: content.id, content, ...(lastFound !== undefined && { lastFound }), ...(origin !== undefined && { origin }) }
  }
  const heirs = heirsOf(wished, (base) => { const place = places.get(base); return place && entryAt(place) }, (apart) => places.has(apart))
  const originIn = (base: string, wish: string): string => (heirs.get(base) === wish ? base : apartFrom(base, wish))
  // A number or a link that has no entry by its name can be one of the same table under another name. One that another find of the list has already is not given away
  const tables = new Map<string, Map<string, Place[]>>()
  /** The numbers or links of a table by their id and by what they mean. */
  const inTable = (kind: EntryKind, base: string): Map<string, Place[]> => {
    let known = tables.get(base)
    if (known) return known
    known = new Map()
    for (const place of among.get(base) ?? []) for (const one of [entryAt(place).id, ...meaningsOf(kind, entryAt(place))]) known.set(one, [...(known.get(one) ?? []), place])
    tables.set(base, known)
    return known
  }
  const renamed = new Map<string, Place>()
  const has = new Set(wished.flatMap(({ wish, base }) => { const place = base === null ? undefined : places.get(originIn(base, wish)); return place ? [place] : [] }))
  const isSaid = new Set(said.values())
  for (const [index, { find, wish, base }] of wished.entries()) {
    if (base === null || said.has(index) || !isOneOfMany(find.kind, find.content) || places.has(originIn(base, wish)) || renamed.has(originIn(base, wish))) continue
    const meaning = meaningOf(find.kind, find.content)
    const same = [wish, ...(meaning === null ? [] : [meaning])].flatMap((one) => inTable(find.kind, base).get(one) ?? []).find((place) => !has.has(place) && !(place.list === 'entries' && isSaid.has(place.index)))
    if (same) { renamed.set(originIn(base, wish), same); has.add(same) }
  }

  // First the place and the id of each find, because one find can name another one that comes later in the list.
  const { placed } = report
  const keyAt = new Map<string, string | null>()
  for (const [index, { find, wish, base, text }] of wished.entries()) {
    if (base === null) { report.withoutSource++; report.keys.push(null); continue }
    const wishedOrigin = originIn(base, wish)
    const other = renamed.get(wishedOrigin)
    const origin = (other && entryAt(other).origin) ?? wishedOrigin
    const before = seen.get(origin)
    if (before) { if (before.text !== text) report.twice.push(wish); report.keys.push(keyAt.get(origin) ?? null); continue }
    seen.set(origin, { wish, text })
    const place = other ?? places.get(origin) ?? (said.has(index) ? { list: 'entries' as const, index: said.get(index)! } : undefined)
    const id = place ? (place.list === 'entries' ? entries[place.index]!.content.id : removed[place.index]!.id) : freeId(wish, takenOf(find.kind))
    takenOf(find.kind).add(id)
    placed.push({ index, find, wish, id, origin, text, place })
    keyAt.set(origin, place?.list === 'removed' ? null : entryKey(find.kind, id))
    report.keys.push(keyAt.get(origin)!)
  }
  const ids = new Map<string, string>()
  for (const { find, wish, id } of placed) if (!ids.has(entryKey(find.kind, wish))) ids.set(entryKey(find.kind, wish), id)
  return { ...report, idOf: (kind, id) => ids.get(entryKey(kind, id)) }
}

/** What the map would say with this find: with the ids of the map in the place of the wishes. */
const saysNow = ({ find, id }: Placed, idOf: IdOf): { content: EntryContent; open: OpenPoint[] } => ({ content: followIds(find.kind, { ...find.content, id }, idOf), open: followIdsInPoints(find.kind, find.open ?? [], idOf) })

/** The new finds that each find names, such as the object of an action: without them it would name something that the map does not have. */
function newOnesNamedBy(placed: readonly Placed[]): (index: number) => number[] {
  const byWish = new Map<string, Placed>()
  for (const one of placed) { const key = entryKey(one.find.kind, one.wish); if (!byWish.has(key)) byWish.set(key, one) }
  const byIndex = new Map(placed.map((one) => [one.index, one]))
  return (index) => {
    const { find } = byIndex.get(index) ?? {}
    if (!find) return []
    return [...new Set(referencesIn(find.kind, find.content).flatMap(([field, to]) => {
      const named = fieldOf(find.content as EntryContent, field)
      const other = typeof named === 'string' ? byWish.get(entryKey(to, named)) : undefined
      return other && !other.place && other.index !== index ? [other.index] : []
    }))]
  }
}

/** The chosen finds with the new ones that they name, and those that these name. */
function withNamed(chosen: ReadonlySet<number>, namedBy: (index: number) => number[]): ReadonlySet<number> {
  const all = new Set(chosen)
  for (const index of all) for (const other of namedBy(index)) all.add(other)
  return all
}

/**
 * `standing` fills what the finds do not say: in new entries, and in drafts of the machine that nobody has touched. Said again with another
 * owner, those get the other one. An entry that a person wrote or approved keeps its own.
 *
 * `only`: the places in the list of the finds that a person chose, when they take over one after the other. The new entries that these name
 * come along. The others change nothing, but they have to be in the list, because the chosen ones name them.
 */
export async function mergeDrafts(existing: BusinessMap, found: readonly Find[], by: Program, at: string, standing: Standing = {}, only?: ReadonlySet<number>, onto?: Onto): Promise<{ map: BusinessMap; report: MergeReport }> {
  const entries = [...existing.entries]
  const removed = [...existing.removed]
  const { placed, idOf, twice, withoutSource, keys } = placesOf(existing, found, onto)
  const report: MergeReport = { added: [], updated: [], proposed: [], unchanged: [], stayRemoved: [], twice, withoutSource, placed: keys, sameNames: [] }
  const chosen = only && withNamed(only, newOnesNamedBy(placed))

  for (const one of placed) {
    const { index, find, id, origin, text, place } = one
    if (chosen && !chosen.has(index)) { if (!place) keys[index] = null; continue }
    const { content, open } = saysNow(one, idOf)
    if (!place) {
      const said = withStanding(content, standing)
      entries.push(withOpen({ ...newEntry(find.kind, said, by, at), origin, lastFound: text }, unanswered(open, said)))
      report.added.push(entryKey(find.kind, id))
    } else if (place.list === 'removed') {
      const gone = removed[place.index]!
      report.stayRemoved.push(entryKey(gone.kind, gone.id))
      if (gone.foundAgain === undefined || gone.lastFound !== text) removed[place.index] = { ...gone, lastFound: text, foundAgain: { at, content } }
    } else {
      const next = await joined(entries[place.index]!, { content, open, text, origin }, by, at, standing)
      entries[place.index] = next.entry
      report[next.how].push(keyOf(next.entry))
    }
  }
  const map = { entries, removed }
  report.sameNames = sameNames(map)
  return { map, report }
}

export interface Compared {
  /** What `mergeDrafts` would do with it. */
  becomes: 'added' | 'updated' | 'proposed' | 'unchanged' | 'stayRemoved'
  /** The entry that it belongs to, or what a new one would be called. */
  id: string
  /** Null for a new one. Of one that was taken out: what the machine found last is not kept, so null too. */
  before: MapEntry | null
  content: EntryContent
  open: OpenPoint[]
  /** Places in the list of the new finds that come along with it. */
  with: number[]
}

/** What `mergeDrafts` would do with each find, for a person who decides first. Null: the find has no source, or came twice. Nothing changes. */
export async function compareDrafts(existing: BusinessMap, found: readonly Find[], by: Program, at: string, onto?: Onto): Promise<(Compared | null)[]> {
  const { placed, idOf } = placesOf(existing, found, onto)
  const namedBy = newOnesNamedBy(placed)
  const result = found.map((): Compared | null => null)
  for (const one of placed) {
    const { index, id, origin, text, place } = one
    const said = saysNow(one, idOf)
    const more = [...withNamed(new Set([index]), namedBy)].filter((other) => other !== index)
    if (!place || place.list === 'removed') { result[index] = { becomes: place ? 'stayRemoved' : 'added', id: place ? existing.removed[place.index]!.id : id, before: null, ...said, with: place ? [] : more }; continue }
    const before = existing.entries[place.index]!
    const { how } = await joined(before, { ...said, text, origin }, by, at, {})
    result[index] = { becomes: how, id, before, content: withKnown(said.content, before.content), open: said.open, with: how === 'unchanged' ? [] : more }
  }
  return result
}

/** Two things can stand at one place, for example two rules on a page, or two numbers of a table. Then the wished id tells them apart. */
const apartFrom = (base: string, wish: string): string => `${base} ${wish}`

/**
 * Of several finds at one place, the wish of the one that belongs to the entry that came from there. That is the one that says the same as
 * last time, or the one with its id (`limit`, which the map may call `limit-2`), and only then the first of the list: a model that reads a page
 * again can name a new rule before the one that everybody knows. A find that already has an entry of its own beside it is no heir, and neither is
 * another number or another link of the same table (`one-of-many.ts`): the entry that is there would be lost to it.
 */
function heirsOf(finds: readonly { find: Find; wish: string; base: string | null; text: string }[], entryAt: (base: string) => Known | undefined, hasOwn: (apart: string) => boolean): Map<string, string> {
  const heirs = new Map<string, { wish: string; claim: number }>()
  for (const { find: { kind, content }, wish, base, text } of finds) {
    if (base === null || hasOwn(apartFrom(base, wish))) continue
    const entry = entryAt(base)
    const claim = entry === undefined ? 0 : entry.lastFound === text ? 3 : entry.id === wish ? 2 : entry.id.replace(/-\d+$/, '') === wish ? 1 : 0
    if (entry !== undefined && claim === 0 && isOneOfMany(kind, content) && !meaningsOf(kind, entry).has(meaningOf(kind, content) ?? '')) continue
    const before = heirs.get(base)
    if (!before || claim > before.claim) heirs.set(base, { wish, claim })
  }
  return new Map([...heirs].map(([base, { wish }]) => [base, wish]))
}

/**
 * What a machine found, as text, to see whether it is news. How many values matched is not: in a database that people work with, 97 in a
 * hundred are 96 tomorrow, and an owner must not get a proposal for that.
 */
export function newsText({ source, ...content }: Find['content']): string {
  const steady = (one: Source): Source => (one.found_by?.share === undefined ? one : { ...one, found_by: { ...one.found_by, share: undefined } })
  return contentText({ ...content, id: '', ...(source === undefined ? {} : { source: Array.isArray(source) ? source.map(steady) : steady(source) }) })
}

/** A find with its place in the map: `place` is where its entry is already, and `id` what the map calls it. */
interface Placed {
  /** Its place in the list of the finds. */
  index: number
  find: Find
  wish: string
  id: string
  origin: string
  text: string
  place: Place | undefined
}

/** The entry with these points, and with no field for them when there are none. */
function withOpen<Of extends { open?: OpenPoint[] }>(entry: Of, open: OpenPoint[]): Of {
  const { open: _open, ...rest } = entry
  return (open.length > 0 ? { ...rest, open } : rest) as Of
}

const standingText = (content: EntryContent): string => JSON.stringify([content.owner, content.valid?.from, content.valid?.until, clockOf(content)])

/** Its own draft, which no person has touched. An approved version may stand beside it. */
export const isUntouched = (entry: MapEntry): boolean => entry.writtenBy.kind === 'program' && (entry.state === 'draft' || entry.state === 'tested')

async function joined(entry: MapEntry, { content, open, text, origin }: { content: EntryContent; open: OpenPoint[]; text: string; origin: string }, by: Actor, at: string, standing: Standing): Promise<{ entry: MapEntry; how: 'unchanged' | 'updated' | 'proposed' }> {
  const isNews = entry.lastFound !== text
  const known = { ...entry, origin, lastFound: text }
  if (isUntouched(entry)) {
    // the clock of a table that has one stays: whoever takes over the next table may live by another one
    const stands = withStanding(withStanding(withClock(content, clockOf(entry.content)), standing), entry.content)
    // The same find again: only what a person says for all of them can be other than before.
    if (!isNews && standingText(stands) === standingText(entry.content)) return { entry: withOpen(entry, unanswered(open, entry.content)), how: 'unchanged' }
    const changed = changeContent(known, stands, by, at)
    // The machine corrects itself, also in what it says about its own draft.
    if (changed.ok) return { entry: withOpen(changed.entry, unanswered(open, stands)), how: changed.entry === known ? 'unchanged' : 'updated' }
  }
  if (!isNews) return { entry, how: 'unchanged' }
  if (contentText(withKnown(content, entry.content)) === contentTextOrNull(entry.content)) return { entry: known, how: 'unchanged' }
  const proposal = withOpen<Proposal>({ content, digest: await textDigest(contentText(content)), at }, unanswered(open, withKnown(content, entry.content)))
  const others = (entry.proposals ?? []).filter((one) => one.digest !== proposal.digest)
  return { entry: { ...known, proposals: [...others, proposal] }, how: 'proposed' }
}

/**
 * Takes a proposal: its content becomes the draft of this person, with what is still open about it. The other proposals stay. The entry
 * keeps its owner and its days when the proposal does not name others, and what people have said about the questions that its table answers.
 */
export function takeProposal(entry: MapEntry, digest: string, by: Actor, at: string): MapEntry | null {
  const proposal = entry.proposals?.find((one) => one.digest === digest)
  if (!proposal) return null
  const changed = changeContent(dropProposal(entry, digest), proposedContent(proposal, entry.content), by, at)
  return changed.ok ? withOpen(changed.entry, unanswered(proposal.open ?? [], changed.entry.content)) : null
}

/** Turns a proposal down. It does not come back, unless the source says something new. */
export function dropProposal(entry: MapEntry, digest: string): MapEntry {
  const { proposals, ...rest } = entry
  const left = proposals?.filter((one) => one.digest !== digest) ?? []
  return left.length > 0 ? { ...rest, proposals: left } : rest
}
