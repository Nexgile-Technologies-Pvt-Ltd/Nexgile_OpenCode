/**
 * MAP-3: what is known of each box of the map, put on it from what the rest of the project says (`MapAround`, read in around.ts):
 *
 * - its **state** (`DESIGN_MAP_STATES` says what each means). A part has the worst of what it has itself and what its pieces have, so
 *   that nothing inside a closed box is hidden; a piece of which nothing could be looked at does not count;
 * - its **differences**: those that wait and those that are decided but not put right yet. A part has those of its pieces, each once,
 *   also when it names two of them;
 * - the **work** on it, how many of its **criteria** are proved, and what became of it **since** the last release.
 *
 * **Which box a thing is about:** a place in a document is about the box that its heading names, else the one that the document is
 * about; a place in the code is about the box that names it most closely. A spec is about the boxes that its design names or
 * describes, or the lasting design of a feature that it changes (MAP-4), and about those that its other documents link. An item is
 * about the boxes of the pages that somebody put on it, and of the difference that it repairs; without them about those of its spec.
 *
 * Pure: the same rows give the same map.
 */
import { DESIGN_MAP_FACTS, DESIGN_MAP_LIMITS, DESIGN_MAP_SHOWS, DESIGN_MAP_STATES, type CloudRunStatus, type DesignMapDifference, type DesignMapFact, type DesignMapShow, type DesignMapState, type DesignMapWork, type ProofState } from '@nexgile/platform-client'
import { registryBlocksOfMarkdown } from '../design-docs/registry.ts'
import { boxesOfDocuments, eachOnce, markedBoxes, nameKey, type MapBox, type Place, type SystemMap } from './build.ts'

/** A place in a document, with the words of its heading where it has one. */
export interface DocumentPlace {
  documentId: string
  heading: string | null
}

export interface AroundDifference {
  number: number
  state: 'waits' | 'decided'
  isMine: boolean
  /** The bug that puts it right. */
  itemId: string | null
  places: ReadonlyArray<DocumentPlace | Place>
}

export interface AroundItem {
  id: string
  /** The name of its spec; null for one without. */
  spec: string | null
  /** The pages that somebody put on it. */
  places: readonly DocumentPlace[]
}

export interface AroundWork extends AroundItem, Pick<DesignMapWork, 'key' | 'title' | 'status' | 'run'> {}

/** A spec whose requirements or tasks link a design document, are linked by one, or name a component; or that changes the feature the document is about. */
export interface AroundAsk {
  spec: string
  documentId: string | null
  component: string | null
}

export interface AroundRelease {
  id: string
  name: string
  at: Date
  /** The documents that it holds: null for one whose text is still the same, else the text that it had. */
  held: ReadonlyMap<string, string | null>
  /** The items that were finished since. */
  done: readonly AroundItem[]
}

export interface MapAround {
  differences: readonly AroundDifference[]
  asks: readonly AroundAsk[]
  work: readonly AroundWork[]
  /** By the name of a spec: each of its criteria, and whether it is proved; null when nobody asked. */
  criteria: ReadonlyMap<string, ReadonlyArray<{ id: string; state: ProofState }>> | null
  /** Null when nobody asked, or nothing is frozen. */
  release: AroundRelease | null
  shows: readonly DesignMapShow[]
  failed: ReadonlySet<DesignMapFact>
  /** A look at the code before this does not count any more; null: every one counts. */
  checkedAfter: Date | null
}

export const NOTHING_AROUND: MapAround = { differences: [], asks: [], work: [], criteria: null, release: null, shows: DESIGN_MAP_SHOWS, failed: new Set(), checkedAfter: null }

export interface KnownOfBox {
  state: DesignMapState
  differences: number
  missing: number
  decided: number
  checkedAt: Date | null
  work: AroundWork[]
  tests: { criteria: number; proved: number; failed: number } | null
  since: { text: 'new' | 'changed' | null; done: number } | null
}

export interface KnownOfMap {
  of(box: MapBox): KnownOfBox
  /** Every difference with its boxes, in the order in which they are answered. */
  differences: DesignMapDifference[]
  release: { id: string; name: string; at: Date } | null
  shows: DesignMapShow[]
  failed: DesignMapFact[]
}

/** `DESIGN_MAP_STATES` has the worst first. */
const worst = (states: readonly DesignMapState[]): DesignMapState => DESIGN_MAP_STATES.find((s) => states.includes(s))!

/** What a box has of its own, before its pieces count for it. */
interface Own {
  waits: Set<number>
  decided: Set<number>
  work: Set<AroundWork>
  done: Set<string>
  specs: Set<string>
}

/** Order of the items on a box: what waits for a person, what an agent does, then what people do. */
const RUN_ORDER: ReadonlyArray<CloudRunStatus | null> = ['needs_you', 'running', 'starting', 'queued', null]

export function knownOf(map: SystemMap, around: MapAround = NOTHING_AROUND): KnownOfMap {
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  const ofDocument = Map.groupBy(map.boxes.flatMap((b) => b.documents.map((d) => ({ b, id: d.id }))), (x) => x.id)
  const own = new Map(map.boxes.map((b): [string, Own] => [b.id, { waits: new Set(), decided: new Set(), work: new Set(), done: new Set(), specs: new Set() }]))

  /** The box that a place in a document is about; none in a text about the whole, or about a feature. */
  const ofPlace = ({ documentId, heading }: DocumentPlace): string[] => {
    const boxes = (ofDocument.get(documentId) ?? []).map((x) => x.b)
    const key = heading === null ? '' : nameKey(heading)
    const named = key === '' ? undefined : boxes.find((b) => b.own?.id !== documentId && [b.name, b.component].some((n) => n !== null && nameKey(n) === key))
    const at = named ?? boxes.find((b) => b.own?.id === documentId)
    return at ? [at.id] : []
  }
  const boxesOf = boxesOfDocuments(map)
  const ofSpec = new Map<string, Set<string>>()
  const add = (spec: string, boxes: Iterable<string>) => {
    const all = ofSpec.get(spec) ?? new Set()
    for (const id of boxes) all.add(id)
    ofSpec.set(spec, all)
  }
  for (const d of map.input.documents) if (d.scope === null && d.spec !== null) add(d.spec, boxesOf(d.id))
  const byComponent = new Map(map.boxes.flatMap((b) => (b.component === null ? [] : [[nameKey(b.component), b.id] as const])))
  const features = new Set(map.input.documents.flatMap((d) => (d.scope === 'feature' ? [d.id] : [])))
  for (const a of around.asks) {
    // the design of a feature is about the boxes that it names, as the design of a spec is
    if (a.documentId !== null) add(a.spec, features.has(a.documentId) ? boxesOf(a.documentId) : map.boxes.flatMap((b) => (b.own?.id === a.documentId ? [b.id] : [])))
    const named = a.component === null ? undefined : byComponent.get(nameKey(a.component))
    if (named) add(a.spec, [named])
  }
  for (const [spec, boxes] of ofSpec) for (const id of boxes) own.get(id)?.specs.add(spec)

  // ── the differences ───────────────────────────────────────────────────────
  const repaired = new Map<string, string[]>()
  const differences = around.differences.map((d): DesignMapDifference => {
    const boxes = [...new Set(d.places.flatMap((p) => ('documentId' in p ? ofPlace(p) : markedBoxes(map.boxes, [p]))))]
    for (const id of boxes) own.get(id)![d.state].add(d.number)
    if (d.itemId !== null) repaired.set(d.itemId, [...(repaired.get(d.itemId) ?? []), ...boxes])
    return { number: d.number, state: d.state, isMine: d.isMine, boxes: boxes.slice(0, DESIGN_MAP_LIMITS.boxes) }
  })

  // ── the work ──────────────────────────────────────────────────────────────
  const ofItem = (i: AroundItem): Iterable<string> => {
    const named = new Set([...i.places.flatMap(ofPlace), ...(repaired.get(i.id) ?? [])])
    return named.size > 0 || i.spec === null ? named : (ofSpec.get(i.spec) ?? [])
  }
  for (const w of around.work) for (const id of ofItem(w)) own.get(id)?.work.add(w)
  for (const i of around.release?.done ?? []) for (const id of ofItem(i)) own.get(id)?.done.add(i.id)

  // ── each box, with what its pieces have ───────────────────────────────────
  const failed = around.failed
  const isLongAgo = (b: MapBox) => around.checkedAfter !== null && b.checkedAt !== null && b.checkedAt < around.checkedAfter
  const stateOf = (b: MapBox): DesignMapState => {
    const { waits, decided } = own.get(b.id)!
    if (waits.size > 0 || b.missing.length > 0) return 'differs'
    if (failed.has('differences') && b.isWritten) return 'unknown'
    if (decided.size > 0) return 'decided'
    return b.state === 'matches' && isLongAgo(b) ? 'not_checked' : b.state
  }
  const textSince = (b: MapBox): 'new' | 'changed' | null => (around.release ? changeOf(b, around.release.held) : null)
  const pieces = Map.groupBy(map.boxes.filter((b) => b.parent !== null && byId.has(b.parent)), (b) => b.parent!)

  const order = (w: AroundWork) => RUN_ORDER.indexOf(w.run)
  const of = (box: MapBox): KnownOfBox => {
    const all = [box, ...(pieces.get(box.id) ?? [])]
    const union = <T>(which: (o: Own) => ReadonlySet<T>): Set<T> => new Set(all.flatMap((b) => [...which(own.get(b.id)!)]))
    const missing = eachOnce(all.flatMap((b) => b.missing)).length
    // a piece that names no place in the code has nothing that could be looked at: it does not keep its part from matching
    const inside = all.slice(1).flatMap((b) => {
      const state = stateOf(b)
      return state === 'not_written' || (state === 'not_checked' && b.code.length === 0) ? [] : [{ b, state }]
    })
    const state = worst([stateOf(box), ...inside.map((x) => x.state)])
    // the look that is the longest ago speaks for the whole; there is none while something was never looked at
    const looks = [box, ...inside.map((x) => x.b)].map((b) => b.checkedAt)
    const isWhole = state === 'matches' || state === 'not_checked'
    const checkedAt = !isWhole ? box.checkedAt : looks.includes(null) ? null : looks.reduce((a, b) => (a! < b! ? a : b))!
    const texts = all.map(textSince)
    const criteria = around.criteria
    const proofs = criteria === null ? [] : [...union((o) => o.specs)].flatMap((spec) => criteria.get(spec) ?? [])
    return {
      state,
      differences: union((o) => o.waits).size + missing,
      missing,
      decided: union((o) => o.decided).size,
      checkedAt,
      work: [...union((o) => o.work)].toSorted((a, b) => order(a) - order(b)),
      tests: proofs.length === 0 ? null : { criteria: proofs.length, proved: proofs.filter((p) => p.state === 'proved').length, failed: proofs.filter((p) => p.state === 'failed').length },
      since: around.release ? { text: texts[0] ?? (texts.some((s) => s !== null) ? 'changed' : null), done: union((o) => o.done).size } : null,
    }
  }
  return { of, differences, release: around.release && { id: around.release.id, name: around.release.name, at: around.release.at }, shows: [...around.shows], failed: DESIGN_MAP_FACTS.filter((f) => failed.has(f)) }
}

/** What became of the words of one box since the release: its own document, or its block in another one. A box that is only named has no words. */
function changeOf(b: MapBox, held: ReadonlyMap<string, string | null>): 'new' | 'changed' | null {
  const at = b.own?.id ?? b.blockIn ?? b.documents[0]?.id
  if (at === undefined) return null
  const before = held.get(at)
  if (before === undefined) return 'new'
  if (before === null) return null
  if (b.own !== null) return 'changed'
  if (b.component === null) return nameKey(before).includes(nameKey(b.name)) ? null : 'new'
  const was = registryBlocksOfMarkdown(before).find((r) => nameKey(r.name) === nameKey(b.component!))
  if (!was) return 'new'
  return b.block !== null && Bun.deepEquals(was.details, b.block) ? null : 'changed'
}
