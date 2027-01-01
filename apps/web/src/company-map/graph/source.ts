/**
 * Where the graph gets its entries from, and where it keeps the places of its boxes (GRF-1). The page hears what others change and reads that (GRF-5), and every few minutes everything; an
 * answer with the same entries changes nothing in the picture.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { GraphEntry, GroupBy } from '@nexgile/agent-ontology/graph'
import type { Place } from '@nexgile/agent-picture/map'
import type { LookersLine } from './lookers'
import { MapReader, type ReaderState } from './reader'
import type { Names } from './words'

/** Boxes stand somewhere else when they are in groups, so each way to group them has places of its own. */
export const VIEWS = ['none', 'source', 'area', 'owner'] as const satisfies readonly (GroupBy | 'none')[]
export type MapView = (typeof VIEWS)[number]
export type Places = ReadonlyMap<string, Place>

export interface MapAnswer {
  /** Everything that the person may see, and nothing else. */
  entries: readonly GraphEntry[]
  places: Readonly<Record<MapView, Places>>
  names?: Names
  /** They may write entries, and so they may also move boxes for everybody. */
  mayWrite: boolean
  /** They may approve and reject. */
  mayApprove?: boolean
  /** There are many: what is in them comes with `parts`. */
  isShort?: boolean
  /** How many more the person may see that have no box here, such as a match of two lists, and how many of them wait. */
  beside?: { entries: number; waiting: number }
}
/** Some entries, with everything that the graph has of them. One that was asked for and is not among them is not there. */
export interface MapParts extends Pick<MapAnswer, 'entries' | 'places' | 'names'> {
  /** More name them than one answer holds. */
  isMore?: boolean
}
export interface GraphSource {
  read(signal: AbortSignal): Promise<MapAnswer>
  /** `isNear`: also what names them. Left out: everything is read again for each change. */
  parts?(keys: readonly string[], isNear: boolean, signal: AbortSignal): Promise<MapParts>
  /** Keys of the entries that have these letters anywhere in them. Of a short answer the page has only the names. */
  find?(words: string, signal: AbortSignal): Promise<readonly string[]>
  /** These boxes stand here from now on. The others stay where they are. */
  keep(view: MapView, places: Places): Promise<void>
  /** Calls back with the key of an entry that somebody changed, or with null when nobody knows what changed, as long as somebody looks. */
  hear?(onChange: (key: string | null) => void): () => void
  /** Who else looks at it. */
  lookers?: LookersLine
}
export interface MapRead extends ReaderState {
  /** Done when the newest answer is there, and not before: whoever has changed something takes their own picture of it away then. `keys`: only these have changed. */
  again(keys?: readonly string[]): Promise<void>
  /** Shown at once, and kept. False: it could not be kept. */
  keep(view: MapView, places: Places): Promise<boolean>
  /** Somebody looks at these boxes from near: what is in them comes into `details`. */
  look(keys: readonly string[]): void
  find?: GraphSource['find']
  lookers?: LookersLine
}

export function useMapEntries(source: GraphSource): MapRead {
  const reader = useMemo(() => new MapReader(source), [source])
  useEffect(() => reader.start(), [reader])
  const state = useSyncExternalStore(reader.subscribe, reader.now)
  return { ...state, again: reader.again, keep: reader.keep, look: reader.look, ...(source.find && { find: source.find }), ...(source.lookers && { lookers: source.lookers }) }
}
