/** A large map comes without what is in its entries (GRF-5), and a page reads only what somebody else has changed in it. Pure, for the server and for the page. */
import { FAR, type GraphEntry, graphKey, namedIn } from './entry.ts'

/** An entry without what only matters near to it: its fields, its table, its documents, and what people also say for it. */
export function shortOf<T extends GraphEntry>({ fields, also: _also, papers: _papers, place: _place, fieldCount, ...entry }: T): Omit<T, 'fields' | 'also' | 'papers' | 'place'> {
  const count = fieldCount ?? fields?.length ?? 0
  return { ...entry, ...(count > 0 && { fieldCount: count }) } as Omit<T, 'fields' | 'also' | 'papers' | 'place'>
}

/** What names one of these, and what names that, as far as it says where something stands. Without these themselves. */
export function namersOf(entries: readonly GraphEntry[], keys: readonly string[]): string[] {
  const all = new Set(keys)
  const names = entries.map((entry) => ({ key: graphKey(entry), named: namedIn(entry) })).filter(({ named }) => named.length > 0)
  for (let next = new Set(keys), far = 0; next.size > 0 && far < FAR; far++) {
    const found = new Set(names.flatMap(({ key, named }) => (!all.has(key) && named.some((one) => next.has(one)) ? [key] : [])))
    for (const key of found) all.add(key)
    next = found
  }
  return [...all].slice(new Set(keys).size)
}

/**
 * The entries after somebody has read some of them again. `asked`: one of these that is not among `read` is not there any more. `moved`: those that came, went, or stand in other sources:
 * only what names one of these says something else now. What says the same stays the same object.
 */
export function withRead(entries: readonly GraphEntry[], asked: readonly string[], read: readonly GraphEntry[]): { entries: readonly GraphEntry[]; moved: string[] } {
  const now = new Map(read.map((entry) => [graphKey(entry), entry]))
  const wanted = new Set([...asked, ...now.keys()])
  const before = new Map(entries.flatMap((entry) => { const key = graphKey(entry); return wanted.has(key) ? [[key, entry] as const] : [] }))
  const isSame = (a: GraphEntry | undefined, b: GraphEntry | undefined): boolean => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b))
  const changed = new Set([...wanted].filter((key) => !isSame(before.get(key), now.get(key))))
  if (changed.size === 0) return { entries, moved: [] }
  const all = entries.flatMap((entry) => { const key = graphKey(entry); return changed.has(key) ? (now.get(key) ?? []) : [entry] })
  const isNew = [...changed].filter((key) => !before.has(key))
  if (isNew.length > 0) {
    all.push(...isNew.map((key) => now.get(key)!))
    const keys = new Map(all.map((entry) => [entry, graphKey(entry)]))
    all.sort((a, b) => (keys.get(a)! < keys.get(b)! ? -1 : 1))
  }
  const sources = (entry: GraphEntry | undefined): string | undefined => entry && JSON.stringify(entry.sources)
  return { entries: all, moved: [...changed].filter((key) => sources(before.get(key)) !== sources(now.get(key))) }
}
const ordered = (entry: GraphEntry | undefined): unknown => entry && Object.entries(entry).filter(([, value]) => value !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))
