/** The entries of the graph as they are after somebody's changes, which only they see (GRF-2). Pure. */
import { type GraphEntry, graphEntryOf, type GraphKind, graphKey, placed } from '@nexgile/agent-ontology/graph'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import type { MapText } from '@nexgile/agent-ontology/edit'
import type { KnownSource } from '../../sources'
import type { MapAnswer } from '../source'
import type { Lag } from './desk'

const NOT_OF_A_SOURCE = /^(?:document|person|code|program) /
/** What a text says in the graph. Where it stands nobody has to read again: an entry stays in its source, and a thing stands in those of its objects. */
function entryOf({ kind, id, content, area, sources }: MapText, state: GraphEntry['state'], before: GraphEntry | undefined, of: (key: string) => GraphEntry | undefined): GraphEntry | null {
  const { area: _own, ...said } = content
  const entry = graphEntryOf({ kind, content: { ...said, id, title: typeof content.title === 'string' ? content.title : '' } as EntryContent, state })
  if (entry === null) return null
  const ofParts = (entry.parts ?? []).flatMap((key) => of(key)?.sources ?? [])
  const known = kind === 'thing' ? (ofParts.length > 0 ? ofParts : entry.sources) : (before?.sources ?? (sources.length > 0 ? sources.filter((one) => !NOT_OF_A_SOURCE.test(one)).map((one) => one.slice(one.indexOf(' ') + 1)) : entry.sources))
  return { ...entry, sources: [...new Set(known)], ...(before?.papers && { papers: before.papers }), ...(area !== null && { area }) }
}

/** `mine`: what the person has changed and not saved. `lag`: what is saved, and not yet in these entries. */
export function withChanges(entries: readonly GraphEntry[], mine: ReadonlyArray<{ key: string; after: MapText | null }>, lag: readonly Lag[] = []): readonly GraphEntry[] {
  if (mine.length + lag.length === 0) return entries
  const changes = new Map<string, { after: MapText | null; state: GraphEntry['state'] }>()
  for (const { key, after, state } of lag) changes.set(key, { after: state === 'removed' ? null : after, state: state === 'removed' ? 'draft' : state })
  for (const { key, after } of mine) changes.set(key, { after, state: 'draft' })
  const before = new Map(entries.map((entry) => [graphKey(entry), entry]))
  const now = new Map<string, GraphEntry>()
  const put = (key: string): void => {
    const change = changes.get(key)
    const was = before.get(key)
    const entry = change === undefined ? was : change.after && entryOf(change.after, change.state, was, (one) => now.get(one) ?? before.get(one))
    if (entry) now.set(key, entry)
  }
  const keys = [...new Set([...before.keys(), ...changes.keys()])]
  // a thing stands where its objects stand, so they come first
  for (const key of keys) if (!key.startsWith('thing/')) put(key)
  for (const key of keys) if (key.startsWith('thing/')) put(key)
  const has = (key: string | undefined): key is string => key !== undefined && now.has(key)
  const all = keys.flatMap((key): GraphEntry[] => {
    const entry = now.get(key)
    if (!entry) return []
    const { from, to, parts, about, ...rest } = entry
    return [{ ...rest, ...(has(from) && { from }), ...(has(to) && { to }), ...(parts && { parts: parts.filter(has) }), ...(about && { about: about.filter(has) }) }]
  })
  // what says the same is the same object, so that nobody reads or draws it again
  return placed(all).map((entry) => { const was = before.get(graphKey(entry)); return was && JSON.stringify(was) === JSON.stringify(entry) ? was : entry })
}
export const isBoxKind = (kind: string): kind is Exclude<GraphKind, 'link'> => kind !== 'link' && kind !== 'match'

/** What the texts name, by their name: the answer knows it of its own entries, and an entry that is not saved yet can be the first of its source or of this person. */
export const namesWith = (names: MapAnswer['names'], user: { id: string; displayName?: string | null; email?: string | null }, sources: readonly Pick<KnownSource, 'key' | 'otherKeys' | 'name'>[]): Record<string, string> => ({
  [`person:${user.id}`]: user.displayName?.trim() || user.email || '', ...Object.fromEntries(sources.flatMap(({ key, otherKeys, name }) => [key, ...otherKeys].map((one) => [`source:${one}`, name]))), ...names,
})
