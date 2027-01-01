/**
 * `/dev/map` (development builds only, GRF-1): the graph of the company map with made-up entries, for reviews and for the browser tests. Behind `?`:
 * `sample` (a number for a company of that size, a name of `CORNERS`, or `no-area` for 5,000 things without one), `wait` (milliseconds of each answer), `fail` (`1`: every read fails, `later`: every
 * one after the first, `keep`: places cannot be kept, `parts`: nor what is in a box of a large map be read), `may` (`no`: somebody who only looks). `window.mapSample` changes the entries, as somebody else would.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { graphKey, hasWords, shortOf } from '@nexgile/agent-ontology/graph'
import { GraphScreen } from '../company-map/graph/GraphScreen'
import type { Looker } from '../company-map/graph/lookers'
import type { GraphSource, MapAnswer, MapView, Places } from '../company-map/graph/source'
import { navigateShell, useShellSearch } from '../shell/router'
import { company, CORNERS, EXAMPLE, withoutArea } from './map-sample'

interface Sample {
  entries: MapAnswer['entries']
  places: Record<MapView, Places>
  /** So many times places were kept, and how many at last. */
  kept: number[]
  /** Says that somebody else has changed the entry with this key, as the service does. Before that only the look of every minute finds it. */
  tell?(key: string | null): void
  /** These people look at it too. `said`: what this page says of itself. */
  look?(people: readonly Looker[], more?: number): void
  said: (string | null)[]
}
declare global {
  interface Window { mapSample?: Sample }
}
const OWN = ['sample', 'wait', 'fail', 'may'] as const

export default function DevMapPage() {
  const search = useShellSearch()
  const own = useMemo(() => {
    const given = new URLSearchParams(search)
    return Object.fromEntries(OWN.flatMap((name) => (given.has(name) ? [[name, given.get(name)!]] : []))) as Partial<Record<(typeof OWN)[number], string>>
  }, [search])
  const key = JSON.stringify(own)
  const [source, setSource] = useState<GraphSource | null>(null)
  useEffect(() => {
    const { sample = 'example', wait = '0', fail, may } = JSON.parse(key) as typeof own
    const store: Sample = (window.mapSample = { entries: sample === 'example' ? EXAMPLE : sample === 'no-area' ? withoutArea(5_000) : (CORNERS[sample] ?? company(Number(sample) || 0)), places: { none: new Map(), source: new Map(), area: new Map(), owner: new Map() }, kept: [], said: [] })
    const soon = (): Promise<void> => new Promise((done) => setTimeout(done, Number(wait)))
    let reads = 0
    setSource({
      async read() {
        await soon()
        if (fail === '1' || (fail === 'later' && reads++ > 0)) throw new Error('made up')
        performance.mark('company-map-answer')
        const isShort = store.entries.length > 2_000
        return { entries: isShort ? store.entries.map(shortOf) : store.entries, places: { ...store.places }, mayWrite: may !== 'no', ...(isShort && { isShort }) }
      },
      async parts(keys) {
        await soon()
        if (fail === 'parts') throw new Error('made up')
        const asked = new Set(keys)
        return { entries: store.entries.filter((entry) => asked.has(graphKey(entry))), places: { none: new Map(), source: new Map(), area: new Map(), owner: new Map() } }
      },
      async find(words) {
        await soon()
        if (fail === 'parts') throw new Error('made up')
        return store.entries.filter(hasWords(words)).map(graphKey)
      },
      async keep(view, places) {
        await soon()
        if (fail === 'keep') throw new Error('made up')
        store.kept.push(places.size)
        store.places[view] = new Map([...store.places[view], ...places])
      },
      hear(onChange) {
        store.tell = onChange
        return () => { delete store.tell }
      },
      lookers: {
        async say({ entry }) { store.said.push(entry) },
        hear({ onLine, onPeople }) {
          onLine('made-up')
          store.look = (people, more = 0) => onPeople({ people, more })
          return () => { delete store.look }
        },
      },
    })
  }, [key])
  const hrefOf = useCallback((to: string) => `/dev/map?${new URLSearchParams([...Object.entries(JSON.parse(key) as Record<string, string>), ...new URLSearchParams(to)])}`, [key])
  const go = useCallback((to: string, isStep: boolean) => navigateShell(hrefOf(to), { replace: !isStep }), [hrefOf])
  return (
    <main className="flex h-dvh min-h-0 flex-col bg-background font-sans text-foreground">
      <h1 className="bg-accent-tint px-4 py-3 text-title font-semibold">Company map</h1>
      <div className="min-h-0 flex-1 overflow-auto">{source && <GraphScreen source={source} name="Lumina Lamps" search={search} go={go} hrefOf={hrefOf} />}</div>
    </main>
  )
}
