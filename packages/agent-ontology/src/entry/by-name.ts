/**
 * Finds that are entries of this map by their own id, as in the files that came out of it (USE-9). Where the entry was found first says nothing here: two entries can name the same page, and somebody
 * who corrects the source of one of them means that one still.
 *
 * Such a find says all of an entry. What is not in it is not kept from before, and `Proposal.whole` remembers that for whoever takes it later. The rest is as with every find: what a person wrote or
 * approved stays, and the other content waits beside it.
 */
import { contentText, contentTextOrNull, textDigest } from './canonical.ts'
import { changeContent, newEntry } from './change.ts'
import { entryKey, keyOf, type Actor, type BusinessMap, type MapEntry, type Proposal } from './entry.ts'
import { sameNames } from './map.ts'
import { dropProposal, isUntouched, type Find, type MergeReport } from './merge.ts'

/** So many refusals an entry remembers. */
const MOST_REFUSALS = 20
/** Turns a proposal down. One that says all of the entry is remembered: it can come again with every set of the same files. */
export function turnDown(entry: MapEntry, digest: string): MapEntry {
  const isWhole = entry.proposals?.some((one) => one.digest === digest && one.whole)
  const left = dropProposal(entry, digest)
  return isWhole ? { ...left, turnedDown: [...(entry.turnedDown ?? []).filter((one) => one !== digest), digest].slice(-MOST_REFUSALS) } : left
}

type Joined = { entry: MapEntry; how: 'unchanged' | 'updated' | 'proposed' }

/** What a find with this content does to an entry. */
async function joinedByName(entry: MapEntry, content: MapEntry['content'], by: Actor, at: string): Promise<Joined> {
  const text = contentText(content)
  // what counts is said again while a newer draft is written: nobody wants to change anything
  if (text === contentTextOrNull(entry.content) || (entry.inUse && text === contentTextOrNull(entry.inUse.content))) return { entry, how: 'unchanged' }
  if (isUntouched(entry)) {
    const changed = changeContent(entry, content, by, at)
    if (changed.ok) return { entry: changed.entry, how: 'updated' }
  }
  const digest = await textDigest(text)
  if (entry.proposals?.some((one) => one.digest === digest && one.whole)) return { entry, how: 'unchanged' }
  const proposal: Proposal = { content, digest, at, whole: true }
  return { entry: { ...entry, proposals: [...(entry.proposals ?? []).filter((one) => one.digest !== digest), proposal] }, how: 'proposed' }
}

/** `mergeDrafts` for finds that have an id each, and only once. One that somebody took out stays out. */
export async function mergeByName(existing: BusinessMap, found: readonly Find[], by: Actor & { kind: 'program' }, at: string): Promise<{ map: BusinessMap; report: MergeReport }> {
  const entries = [...existing.entries]
  const places = new Map(entries.map((entry, index) => [keyOf(entry), index]))
  const out = new Set(existing.removed.map(({ kind, id }) => entryKey(kind, id)))
  const report: MergeReport = { added: [], updated: [], proposed: [], unchanged: [], stayRemoved: [], twice: [], withoutSource: 0, placed: [], sameNames: [] }
  for (const { kind, content } of found) {
    if (content.id === undefined) throw new Error('a find by name has an id')
    const key = entryKey(kind, content.id)
    const index = places.get(key)
    report.placed.push(out.has(key) ? null : key)
    if (out.has(key)) { report.stayRemoved.push(key); continue }
    const said = content as MapEntry['content']
    if (index === undefined) {
      places.set(key, entries.push(newEntry(kind, said, by, at)) - 1)
      report.added.push(key)
      continue
    }
    const { entry, how } = await joinedByName(entries[index]!, said, by, at)
    entries[index] = entry
    report[how].push(key)
  }
  const map = { entries, removed: [...existing.removed] }
  report.sameNames = sameNames(map)
  return { map, report }
}
