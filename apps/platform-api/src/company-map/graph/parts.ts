/**
 * Some entries of the graph, with everything that it has of them (GRF-5, docs/cloud/company-map-graph.md): for the boxes that somebody looks at, and for an entry that somebody else has just
 * changed. What comes out is the same as these entries are in the whole graph, and nothing says what was left out: an entry that is not there for this person is not among them.
 */
import type { OrgTx } from '@nexgile/db'
import { FAR, graphEntryOf, graphKey, namedIn } from '@nexgile/agent-ontology/graph'
import { COMPANY_MAP_GRAPH_LIMITS as L, type CompanyMapGraphParts } from '@nexgile/platform-client'
import { openSources, seesDrafts, type Viewer } from '../access.ts'
import { seenEntries, type SeenEntry } from '../counting.ts'
import { keyOfName, nameOf } from '../needs.ts'
import { namersOf } from '../store.ts'
import { withFaces } from './faces.ts'
import { placesFor } from './places.ts'
import { namesOfOwners, readPlaces } from './store.ts'

/** What stands in the graph, before anybody looks whether the others are there. */
const ownOf = ({ kind, id, title, content, state }: SeenEntry) => (state === 'removed' ? null : graphEntryOf({ kind, content: { ...content, id, title }, state }))

export async function partsFor(tx: OrgTx, viewer: Viewer, { of, near }: { of: readonly string[]; near?: boolean }): Promise<CompanyMapGraphParts> {
  const seen = new Map<string, SeenEntry>()
  const asked = new Set<string>()
  const read = async (names: readonly string[]): Promise<SeenEntry[]> => {
    const fresh = names.filter((name) => !asked.has(name))
    for (const name of fresh) asked.add(name)
    const entries = fresh.length === 0 ? [] : await seenEntries(tx, viewer, fresh.map(keyOfName))
    for (const entry of entries) seen.set(nameOf(entry), entry)
    return entries
  }
  const wanted = new Set(of)
  await read(of)
  let more = false
  if (near) {
    const open = await openSources(tx, viewer)
    // what stands nowhere by itself stands where that stands which it names, so what names such an entry changes with it
    for (let next: readonly string[] = of, far = 0; next.length > 0 && far < FAR && !more; far++) {
      const found = (await Promise.all([seesDrafts(viewer) ? namersOf(tx, open, 'entries', next) : [], namersOf(tx, open, 'texts', next)])).flat().map(({ key }) => nameOf(key))
      const fresh = [...new Set(found)].filter((name) => !wanted.has(name))
      more = wanted.size + fresh.length > L.near
      if (more) break
      for (const name of fresh) wanted.add(name)
      next = (await read(fresh)).filter((entry) => ownOf(entry)?.sources.length === 0).map(nameOf)
    }
  }
  // what these name, to know whether it is there, and further for where it stands
  for (let next = [...seen.values()], far = 0; next.length > 0 && far < FAR; far++) {
    next = (await read(next.flatMap((entry) => { const own = ownOf(entry); return own && (far === 0 || own.sources.length === 0) ? namedIn(own) : [] })))
  }
  const { entries: all, sources } = await withFaces(tx, viewer, [...seen.values()])
  const entries = all.filter((entry) => wanted.has(graphKey(entry)))
  const named = new Set(entries.flatMap((entry) => entry.sources))
  const people = await namesOfOwners(tx, [...new Set(entries.flatMap(({ owner }) => (owner?.startsWith('person:') ? [owner] : [])))])
  return {
    entries, people, sources: Object.fromEntries(Object.entries(sources).filter(([key]) => named.has(key))),
    places: placesFor(entries, await readPlaces(tx, entries.map(graphKey))), ...(more && { more }),
  }
}
