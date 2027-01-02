/** What somebody sees in the graph, with the names of its sources. An entry that two joined sources have stands in the one of the list. */
import type { OrgTx } from '@nexgile/db'
import type { CompanyMapGraph } from '@nexgile/platform-client'
import { askerOf, type Viewer } from '../access.ts'
import type { SeenEntry } from '../counting.ts'
import { facesOfKeys } from '../sources/store.ts'
import { graphEntriesOf } from './answer.ts'

export async function withFaces(tx: OrgTx, viewer: Viewer, seen: readonly SeenEntry[]): Promise<Pick<CompanyMapGraph, 'entries' | 'sources'>> {
  const named = [...new Set(graphEntriesOf(seen).flatMap(({ sources }) => sources))]
  const faces = new Map((await facesOfKeys(tx, askerOf(viewer), named)).map((face) => [face.key, face]))
  return { entries: graphEntriesOf(seen, (key) => faces.get(key)?.source ?? key), sources: Object.fromEntries([...faces.values()].map(({ source, name }) => [source, name])) }
}
