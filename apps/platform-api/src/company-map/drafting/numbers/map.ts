/**
 * DRF-2 (#2447): the map as it would be with numbers that nobody has written yet, so that they can be read, compared and tried as if they stood in it. Drafts are in it too, because a number of
 * a new map rests on tables that nobody has approved. Nobody gets an entry that is not for them, and nothing of it is kept.
 */
import type { SaidNumber } from '@nexgile/agent-ontology/from-queries'
import { withNeeds } from '@nexgile/agent-ontology/drafting/numbers'
import type { BusinessObject, MapThing } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { digestOf } from '../../../studio/ontology/store.ts'
import type { Viewer } from '../../access.ts'
import { ASKED_KINDS, type EntryToAsk, mapOf, type OpenMap } from '../../across/map.ts'
import { type SeenEntry, seenEntries } from '../../counting.ts'
import type { DraftAbout } from '../store.ts'

export interface NewNumber { id: string; title: string; said: SaidNumber }
export interface Change {
  /** With what the numbers need of them. */
  objects: ReadonlyMap<string, BusinessObject>
  numbers: readonly NewNumber[]
  /** Things that know that several rows are one, and new ones of which they are all there is. */
  things?: ReadonlyMap<string, MapThing>
  /** A number without them is none that the map can read. */
  standing: DraftAbout['standing']
}

const KINDS: ReadonlySet<string> = new Set(ASKED_KINDS)
/** What somebody stopped gives no answer, so nothing rests on it. Of two records, a match says that they are the same only when somebody has approved it. */
const isThere = ({ kind, state }: SeenEntry): boolean => KINDS.has(kind) && (kind === 'match' ? state === 'approved' : state !== 'outdated')

/** The digest of a text takes longer than to read it, and an entry is looked at for each number. */
const digests = new WeakMap<object, string>()
const byRevision = new Map<string, string>()
const MOST_KEPT = 20_000
async function digestIn(orgId: string, { kind, id, revision, more, content }: SeenEntry): Promise<string> {
  const key = more ? null : `${orgId} ${kind}/${id} ${revision}`
  const known = key === null ? digests.get(content) : byRevision.get(key)
  if (known !== undefined) return known
  const digest = (await digestOf({ kind: kind as 'object', content })) ?? ''
  if (key === null) digests.set(content, digest)
  else { if (byRevision.size >= MOST_KEPT) byRevision.delete(byRevision.keys().next().value!); byRevision.set(key, digest) }
  return digest
}

/** As this person sees it now. */
export async function draftedMap(tx: OrgTx, viewer: Viewer, { objects, numbers, things = new Map(), standing }: Change): Promise<OpenMap> {
  // a program works for them, and gets the drafts that they see themselves. They go to no model and to nobody else
  const entries = (await seenEntries(tx, { ...viewer, isPerson: true })).filter(isThere)
  const all = await Promise.all(entries.map(async (one): Promise<EntryToAsk> => {
    const { kind, id, title, content, more } = one
    const object = kind === 'object' ? objects.get(id) : undefined
    const thing = kind === 'thing' ? things.get(id) : undefined
    const now = object ? withNeeds(content, object) : thing ? { ...content, in: thing.in } : content
    return { kind, id, title, more, content: now, digest: object || thing ? ((await digestOf({ kind: object ? 'object' : 'thing', content: now } as { kind: 'object'; content: EntryToAsk['content'] })) ?? '') : await digestIn(tx.orgId, one), missing: [] }
  }))
  const own = numbers.map(({ id, title, said }): EntryToAsk => ({ kind: 'number', id, title, more: false, digest: JSON.stringify(said), missing: [], content: { id, title, ...said, ...standing, source: { kind: 'person', ref: standing.owner } } as EntryToAsk['content'] }))
  const isNew = ({ id }: MapThing): boolean => !entries.some((one) => one.kind === 'thing' && one.id === id)
  const more = [...things.values()].filter(isNew).map((thing): EntryToAsk => ({ kind: 'thing', id: thing.id, title: thing.title, more: false, digest: JSON.stringify(thing.in), missing: [], content: { ...thing, ...standing } as unknown as EntryToAsk['content'] }))
  return mapOf(viewer, { version: null, entries: [...all, ...more, ...own] })
}
