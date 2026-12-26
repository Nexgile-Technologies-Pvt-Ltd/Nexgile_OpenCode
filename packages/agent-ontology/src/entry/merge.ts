/**
 * Joins what a machine found with the map that is there.
 *
 * A find belongs to the entry that came from the same place of the same source, not to the one with the same name. What a person wrote,
 * tested in their own words or approved is never overwritten: a different find becomes a proposal beside it. The machine remembers what it
 * found last, so the same find again is no news, and a proposal that a person turned down does not come back.
 */
import type { Source, Validity } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../kinds.ts'
import { contentText, contentTextOrNull, textDigest } from './canonical.ts'
import { changeContent, newEntry } from './change.ts'
import { entryKey, keyOf, type Actor, type BusinessMap, type EntryContent, type EntryFields, type MapEntry, type Proposal } from './entry.ts'
import { freeId, idFrom, sameNames, takenIds } from './map.ts'
import type { OpenPoint } from './open.ts'
import { followIds, followIdsInPoints, type IdOf } from './references.ts'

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

/** What a person says once for everything that a machine found: who answers for it, and when it holds. A machine cannot know either. */
export interface Standing {
  owner?: string
  valid?: Validity
}

/** The content with the owner and the days of `standing`, where it does not say them itself. The same content when nothing was missing. */
export function withStanding<Of extends Standing>(content: Of, { owner, valid }: Standing): Of {
  const fills: Standing = { ...(content.owner === undefined && owner !== undefined && { owner }), ...(content.valid === undefined && valid !== undefined && { valid }) }
  return Object.keys(fills).length > 0 ? { ...content, ...fills } : content
}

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

/**
 * `standing` fills what the finds do not say: in new entries, and in drafts of the machine that nobody has touched. Said again with another
 * owner, those get the other one. An entry that a person wrote or approved keeps its own.
 */
export async function mergeDrafts(existing: BusinessMap, found: readonly Find[], by: Extract<Actor, { kind: 'program' }>, at: string, standing: Standing = {}): Promise<{ map: BusinessMap; report: MergeReport }> {
  const report: MergeReport = { added: [], updated: [], proposed: [], unchanged: [], stayRemoved: [], twice: [], withoutSource: 0, placed: [], sameNames: [] }
  const entries = [...existing.entries]
  const removed = [...existing.removed]
  const places = new Map<string, { list: 'entries' | 'removed'; index: number }>()
  const remember = (origin: string | undefined, place: { list: 'entries' | 'removed'; index: number }) => { if (origin !== undefined && !places.has(origin)) places.set(origin, place) }
  // An entry of a person has no `origin`, but it may name the same place as its source.
  entries.forEach((entry, index) => remember(entry.origin ?? originOf(entry.kind, entry.content) ?? undefined, { list: 'entries', index }))
  removed.forEach((entry, index) => remember(entry.origin, { list: 'removed', index }))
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
  const heirs = heirsOf(wished, (base) => { const place = places.get(base); return place && (place.list === 'entries' ? { id: entries[place.index]!.content.id, lastFound: entries[place.index]!.lastFound } : removed[place.index]!) }, (apart) => places.has(apart))

  // First the place and the id of each find, because one find can name another one that comes later in the list.
  const placed: Placed[] = []
  const keyAt = new Map<string, string | null>()
  for (const { find, wish, base, text } of wished) {
    if (base === null) { report.withoutSource++; report.placed.push(null); continue }
    const origin = heirs.get(base) === wish ? base : apartFrom(base, wish)
    const before = seen.get(origin)
    if (before) { if (before.text !== text) report.twice.push(wish); report.placed.push(keyAt.get(origin) ?? null); continue }
    seen.set(origin, { wish, text })
    const place = places.get(origin)
    const id = place ? (place.list === 'entries' ? entries[place.index]!.content.id : removed[place.index]!.id) : freeId(wish, takenOf(find.kind))
    takenOf(find.kind).add(id)
    placed.push({ find, wish, id, origin, text, place })
    keyAt.set(origin, place?.list === 'removed' ? null : entryKey(find.kind, id))
    report.placed.push(keyAt.get(origin)!)
  }
  const ids = new Map<string, string>()
  for (const { find, wish, id } of placed) if (!ids.has(entryKey(find.kind, wish))) ids.set(entryKey(find.kind, wish), id)
  const idOf: IdOf = (kind, id) => ids.get(entryKey(kind, id))

  for (const { find, id, origin, text, place } of placed) {
    const content: EntryContent = followIds(find.kind, { ...find.content, id }, idOf)
    const open = followIdsInPoints(find.kind, find.open ?? [], idOf)
    if (!place) {
      entries.push(withOpen({ ...newEntry(find.kind, withStanding(content, standing), by, at), origin, lastFound: text }, open))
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

/** Two things can stand at one place, for example two rules on a page. Then the wished id tells them apart. */
const apartFrom = (base: string, wish: string): string => `${base} ${wish}`

/**
 * Of several finds at one place, the wish of the one that belongs to the entry that came from there. That is the one that says the same as
 * last time, or the one with its id (`limit`, which the map may call `limit-2`), and only then the first of the list: a model that reads a page
 * again can name a new rule before the one that everybody knows. A find that already has an entry of its own beside it is no heir.
 */
function heirsOf(finds: readonly { wish: string; base: string | null; text: string }[], entryAt: (base: string) => { id: string; lastFound?: string } | undefined, hasOwn: (apart: string) => boolean): Map<string, string> {
  const heirs = new Map<string, { wish: string; claim: number }>()
  for (const { wish, base, text } of finds) {
    if (base === null || hasOwn(apartFrom(base, wish))) continue
    const entry = entryAt(base)
    const claim = entry === undefined ? 0 : entry.lastFound === text ? 3 : entry.id === wish ? 2 : entry.id.replace(/-\d+$/, '') === wish ? 1 : 0
    const before = heirs.get(base)
    if (!before || claim > before.claim) heirs.set(base, { wish, claim })
  }
  return new Map([...heirs].map(([base, { wish }]) => [base, wish]))
}

/**
 * What a machine found, as text, to see whether it is news. How many values matched is not: in a database that people work with, 97 in a
 * hundred are 96 tomorrow, and an owner must not get a proposal for that.
 */
function newsText({ source, ...content }: Find['content']): string {
  const steady = (one: Source): Source => (one.found_by?.share === undefined ? one : { ...one, found_by: { ...one.found_by, share: undefined } })
  return contentText({ ...content, id: '', ...(source === undefined ? {} : { source: Array.isArray(source) ? source.map(steady) : steady(source) }) })
}

/** A find with its place in the map: `place` is where its entry is already, and `id` what the map calls it. */
interface Placed {
  find: Find
  wish: string
  id: string
  origin: string
  text: string
  place: { list: 'entries' | 'removed'; index: number } | undefined
}

/** The entry with these points, and with no field for them when there are none. */
function withOpen<Of extends { open?: OpenPoint[] }>(entry: Of, open: OpenPoint[]): Of {
  const { open: _open, ...rest } = entry
  return (open.length > 0 ? { ...rest, open } : rest) as Of
}

const standingText = ({ owner, valid }: Standing): string => JSON.stringify([owner, valid?.from, valid?.until])

/** Its own draft, which no person has touched. An approved version may stand beside it. */
const isUntouched = (entry: MapEntry): boolean => entry.writtenBy.kind === 'program' && (entry.state === 'draft' || entry.state === 'tested')

async function joined(entry: MapEntry, { content, open, text, origin }: { content: EntryContent; open: OpenPoint[]; text: string; origin: string }, by: Actor, at: string, standing: Standing): Promise<{ entry: MapEntry; how: 'unchanged' | 'updated' | 'proposed' }> {
  const isNews = entry.lastFound !== text
  const known = { ...entry, origin, lastFound: text }
  if (isUntouched(entry)) {
    const stands = withStanding(withStanding(content, standing), entry.content)
    // The same find again: only who answers for it can be other than before.
    if (!isNews && standingText(stands) === standingText(entry.content)) return { entry: withOpen(entry, open), how: 'unchanged' }
    const changed = changeContent(known, stands, by, at)
    // The machine corrects itself, also in what it says about its own draft.
    if (changed.ok) return { entry: withOpen(changed.entry, open), how: changed.entry === known ? 'unchanged' : 'updated' }
  }
  if (!isNews) return { entry, how: 'unchanged' }
  if (contentText(withStanding(content, entry.content)) === contentTextOrNull(entry.content)) return { entry: known, how: 'unchanged' }
  const proposal = withOpen<Proposal>({ content, digest: await textDigest(contentText(content)), at }, open)
  const others = (entry.proposals ?? []).filter((one) => one.digest !== proposal.digest)
  return { entry: { ...known, proposals: [...others, proposal] }, how: 'proposed' }
}

/**
 * Takes a proposal: its content becomes the draft of this person, with what is still open about it. The other proposals stay. The entry
 * keeps its owner and its days when the proposal does not name others.
 */
export function takeProposal(entry: MapEntry, digest: string, by: Actor, at: string): MapEntry | null {
  const proposal = entry.proposals?.find((one) => one.digest === digest)
  if (!proposal) return null
  const changed = changeContent(dropProposal(entry, digest), withStanding(proposal.content, entry.content), by, at)
  return changed.ok ? withOpen(changed.entry, proposal.open ?? []) : null
}

/** Turns a proposal down. It does not come back, unless the source says something new. */
export function dropProposal(entry: MapEntry, digest: string): MapEntry {
  const { proposals, ...rest } = entry
  const left = proposals?.filter((one) => one.digest !== digest) ?? []
  return left.length > 0 ? { ...rest, proposals: left } : rest
}
