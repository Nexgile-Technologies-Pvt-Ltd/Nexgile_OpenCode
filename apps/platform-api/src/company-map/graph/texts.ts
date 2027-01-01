/**
 * What the entries say that somebody is about to change in the graph (GRF-2, docs/cloud/company-map-graph.md): those that they name, everything that hangs on them, and everything that one of
 * these names. So the page can show what becomes of each before anything is saved. An entry that is not there for this person is left out, and nothing says so.
 */
import type { OrgTx } from '@nexgile/db'
import { around, keyOf, type MapText } from '@nexgile/agent-ontology/edit'
import { COMPANY_MAP_GRAPH_LIMITS as L, type CompanyMapGraphText, type CompanyMapGraphTexts } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Viewer } from '../access.ts'
import { seenEntries } from '../counting.ts'

export async function textsFor(tx: OrgTx, viewer: Viewer, keys: readonly string[]): Promise<CompanyMapGraphTexts> {
  const seen = (await seenEntries(tx, viewer)).map(({ kind, id, content: { source: _source, ...content }, area, sources, state, counts, revision, more }): CompanyMapGraphText => ({ kind, id, content, area, sources, state, counts, revision, more }))
  const map = new Map(seen.map((text) => [keyOf(text), text]))
  const wanted = around(map as ReadonlyMap<string, MapText>, keys)
  const entries = seen.filter((text) => wanted.has(keyOf(text)))
  // nobody can look through that many, and a browser has to keep them
  let bytes = 0
  if (entries.length > L.texts || entries.some(({ content }) => (bytes += Buffer.byteLength(JSON.stringify(content))) > L.textBytes)) {
    throw new ApiError('limit_reached', 'So much hangs on this that it cannot be changed in the picture. Change it in the list of entries.', { details: { limit: 'company_map_texts', max: L.texts } })
  }
  return { entries }
}
