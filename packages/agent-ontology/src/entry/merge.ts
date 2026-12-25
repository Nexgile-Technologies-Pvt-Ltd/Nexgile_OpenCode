/**
 * Joins what a machine found with the map that is there.
 *
 * A find belongs to the entry that came from the same place of the same source, not to the one with the same name. What a person wrote,
 * tested in their own words or approved is never overwritten: a different find becomes a proposal beside it. The machine remembers what it
 * found last, so the same find again is no news, and a proposal that a person turned down does not come back.
 */
import type { Source } from '@nexgile/agent-spec/schema'
import type { EntryKind } from '../kinds.ts'
import { contentText, textDigest } from './canonical.ts'
import { changeContent, newEntry } from './change.ts'
import { entryKey, keyOf, type Actor, type BusinessMap, type EntryContent, type EntryFields, type MapEntry, type Proposal, type RemovedEntry } from './entry.ts'
import { freeId, idFrom, sameNames, takenIds } from './map.ts'

/** One entry as a machine drafted it. Its id is a wish: the map gives it another one when it is taken. */
export interface Find {
  kind: EntryKind
  content: EntryFields & { id?: string }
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
  /** The same name from different places. */
  sameNames: { kind: EntryKind; name: string; ids: string[] }[]
}

/** The place where something was found: the kind of the source, which one, where in it, and for a text also the words. */
export function originOf(kind: EntryKind, content: { source?: Source | Source[] }): string | null {
  const first = Array.isArray(content.source) ? content.source[0] : content.source
  if (!first) return null
  return JSON.stringify([kind, first.kind, first.ref, first.place ?? '', first.kind === 'document' ? (first.quote ?? '') : ''])
}

export async function mergeDrafts(existing: BusinessMap, found: readonly Find[], by: Extract<Actor, { kind: 'program' }>, at: string): Promise<{ map: BusinessMap; report: MergeReport }> {
  const report: MergeReport = { added: [], updated: [], proposed: [], unchanged: [], stayRemoved: [], twice: [], withoutSource: 0, sameNames: [] }
  const entries = [...existing.entries]
  const removed = [...existing.removed]
  const places = new Map<string, { list: 'entries' | 'removed'; index: number }>()
  const remember = (origin: string | undefined, place: { list: 'entries' | 'removed'; index: number }) => { if (origin !== undefined && !places.has(origin)) places.set(origin, place) }
  // An entry of a person has no `origin`, but it may name the same place as its source.
  entries.forEach((entry, index) => remember(entry.origin ?? originOf(entry.kind, entry.content) ?? undefined, { list: 'entries', index }))
  removed.forEach((entry, index) => remember(entry.origin, { list: 'removed', index }))
  const taken = new Map<EntryKind, Set<string>>()
  const takenOf = (kind: EntryKind) => { let ids = taken.get(kind); if (!ids) taken.set(kind, (ids = takenIds(existing, kind))); return ids }
  const seen = new Map<string, string>()

  for (const find of found) {
    const base = originOf(find.kind, find.content)
    if (base === null) { report.withoutSource++; continue }
    const wish = find.content.id ?? idFrom(find.content.title, find.kind)
    // Two things can stand at one place, for example two rules on a page. Then the wished id tells them apart.
    const apart = `${base} ${wish}`
    const origin = places.has(apart) || (seen.has(base) && seen.get(base) !== wish) ? apart : base
    const foundText = contentText({ ...find.content, id: '' })
    if (seen.has(origin)) {
      const place = places.get(origin)!
      const before = place.list === 'entries' ? entries[place.index]!.lastFound : removed[place.index]!.lastFound
      if (before !== foundText) report.twice.push(wish)
      continue
    }
    seen.set(origin, wish)

    const place = places.get(origin)
    if (!place) {
      const id = freeId(wish, takenOf(find.kind))
      takenOf(find.kind).add(id)
      places.set(origin, { list: 'entries', index: entries.length })
      entries.push({ ...newEntry(find.kind, { ...find.content, id }, by, at), origin, lastFound: foundText })
      report.added.push(entryKey(find.kind, id))
    } else if (place.list === 'removed') {
      const gone = removed[place.index]!
      report.stayRemoved.push(entryKey(gone.kind, gone.id))
      if (gone.foundAgain === undefined || gone.lastFound !== foundText) removed[place.index] = noted(gone, find, foundText, at)
    } else {
      const entry = entries[place.index]!
      const next = await joined(entry, { ...find.content, id: entry.content.id }, foundText, origin, by, at)
      entries[place.index] = next.entry
      report[next.how].push(keyOf(entry))
    }
  }
  const map = { entries, removed }
  report.sameNames = sameNames(map)
  return { map, report }
}

const noted = (gone: RemovedEntry, find: Find, foundText: string, at: string): RemovedEntry => ({ ...gone, lastFound: foundText, foundAgain: { at, content: { ...find.content, id: gone.id } } })

async function joined(entry: MapEntry, content: EntryContent, foundText: string, origin: string, by: Actor, at: string): Promise<{ entry: MapEntry; how: 'unchanged' | 'updated' | 'proposed' }> {
  if (entry.lastFound === foundText) return { entry, how: 'unchanged' }
  const known = { ...entry, origin, lastFound: foundText }
  if (contentText(content) === contentText(entry.content)) return { entry: known, how: 'unchanged' }
  // Its own draft, which no person has touched: the machine corrects itself. An approved version beside it stays in use.
  if (entry.writtenBy.kind === 'program' && (entry.state === 'draft' || entry.state === 'tested')) {
    const changed = changeContent(known, content, by, at)
    if (changed.ok) return { entry: changed.entry, how: 'updated' }
  }
  const proposal: Proposal = { content, digest: await textDigest(contentText(content)), at }
  const others = (entry.proposals ?? []).filter((one) => one.digest !== proposal.digest)
  return { entry: { ...known, proposals: [...others, proposal] }, how: 'proposed' }
}

/** Takes a proposal: its content becomes the draft of this person. The other proposals stay. */
export function takeProposal(entry: MapEntry, digest: string, by: Actor, at: string): MapEntry | null {
  const proposal = entry.proposals?.find((one) => one.digest === digest)
  if (!proposal) return null
  const changed = changeContent(dropProposal(entry, digest), proposal.content, by, at)
  return changed.ok ? changed.entry : null
}

/** Turns a proposal down. It does not come back, unless the source says something new. */
export function dropProposal(entry: MapEntry, digest: string): MapEntry {
  const { proposals, ...rest } = entry
  const left = proposals?.filter((one) => one.digest !== digest) ?? []
  return left.length > 0 ? { ...rest, proposals: left } : rest
}
