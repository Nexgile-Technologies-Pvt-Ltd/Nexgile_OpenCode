/**
 * Where the graph gets its entries from, and where it keeps the places of its boxes (GRF-1). The page reads again while somebody looks at it, so what others
 * change comes by itself; an answer with the same entries changes nothing in the picture.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { GraphEntry, GroupBy } from '@nexgile/agent-ontology/graph'
import type { Place } from '@nexgile/agent-picture/map'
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
}
export interface GraphSource {
  read(signal: AbortSignal): Promise<MapAnswer>
  /** These boxes stand here from now on. The others stay where they are. */
  keep(view: MapView, places: Places): Promise<void>
  /** Calls back when something changed in the map, as long as somebody looks. */
  hear?(onChange: () => void): () => void
}

const EVERY_MS = 60_000
/** Many changes at once, as of a program that puts in drafts, are one look at the map. */
const TOGETHER_MS = 400
const APART_MS = 3_000

export interface MapRead {
  answer: MapAnswer | null
  /** Why there is none, or why there is no newer one. */
  error: unknown
  isReading: boolean
  /** Done when the newest answer is there, and not before: whoever has changed something takes their own picture of it away then. */
  again(): Promise<void>
  /** Shown at once, and kept. False: it could not be kept. */
  keep(view: MapView, places: Places): Promise<boolean>
}

export function useMapEntries(source: GraphSource): MapRead {
  const [state, setState] = useState<Pick<MapRead, 'answer' | 'error' | 'isReading'>>({ answer: null, error: null, isReading: true })
  /** The read whose answer counts. One that began before something was kept would bring the old places back. */
  const [turn] = useState(() => ({ now: 0 }))
  const same = useRef('')
  const reading = useRef<AbortController | null>(null)
  const latest = useRef<Promise<void>>(Promise.resolve())
  const readOnce = useCallback(async (): Promise<void> => {
    reading.current?.abort()
    const abort = (reading.current = new AbortController())
    const own = ++turn.now
    setState((before) => ({ ...before, isReading: true }))
    try {
      const answer = await source.read(abort.signal)
      if (own !== turn.now) return
      const text = textOf(answer)
      const isSame = text === same.current
      same.current = text
      setState((before) => ({ answer: isSame && before.answer ? before.answer : answer, error: null, isReading: false }))
    } catch (error) {
      if (own === turn.now) setState((before) => ({ ...before, error, isReading: false }))
    }
  }, [source, turn])
  const read = useCallback(async (): Promise<void> => {
    latest.current = readOnce()
    for (let now: Promise<void> | null = null; now !== latest.current;) await (now = latest.current)
  }, [readOnce])
  useEffect(() => {
    same.current = ''
    setState({ answer: null, error: null, isReading: true })
    void read()
    const isSeen = (): boolean => document.visibilityState === 'visible'
    let last = Date.now()
    const look = (): void => {
      if (!isSeen() || Date.now() - last < EVERY_MS) return
      last = Date.now()
      void read()
    }
    const timer = setInterval(look, 5_000)
    document.addEventListener('visibilitychange', look)
    let heard: ReturnType<typeof setTimeout> | undefined
    const deaf = source.hear?.(() => {
      heard ??= setTimeout(() => {
        heard = undefined
        last = Date.now()
        void read()
      }, Math.max(TOGETHER_MS, last + APART_MS - Date.now()))
    })
    return () => {
      deaf?.()
      clearTimeout(heard)
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
      turn.now++
      reading.current?.abort()
    }
  }, [read, turn, source])
  const keep = useCallback(async (view: MapView, places: Places): Promise<boolean> => {
    turn.now++
    setState((before) => {
      if (!before.answer) return before
      const answer = { ...before.answer, places: { ...before.answer.places, [view]: new Map([...before.answer.places[view], ...places]) } }
      same.current = textOf(answer)
      return { ...before, answer, isReading: false }
    })
    try {
      await source.keep(view, places)
      return true
    } catch {
      return false
    }
  }, [source, turn])
  return { ...state, again: read, keep }
}

const textOf = ({ entries, places, names, mayWrite }: MapAnswer): string => JSON.stringify([entries, names, VIEWS.map((view) => [...places[view]].sort(([a], [b]) => (a < b ? -1 : 1))), mayWrite])
