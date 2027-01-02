/**
 * All facts of a knowledge base at once (KNW-5, docs/agents/knowledge-facts.md, "The whole graph"): as a picture that opens where somebody comes closer, or the same as a table, with the filters
 * for both, what somebody should look at, and all of it to take along. What is chosen stands in the address.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { withLateTexts } from '../../i18n/index.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { factsPath } from '../address.ts'
import type { FactsView } from '../facts.ts'
import { type Asked, askedIn, EVERYTHING, type Filter, isEverything, queryOf, wordsOfAsked } from '../whole/asked.ts'
import { type List, type Listed, listedWords } from '../whole/listed.ts'
import type { OneBase } from '../words.ts'
import { SaveWhole } from './SaveWhole.tsx'
import { type Way, WayBetween } from './WayBetween.tsx'
import { WholeFilters } from './WholeFilters.tsx'
import type { Shot } from './WholePicture.tsx'
import { WorthALook } from './WorthALook.tsx'

/** Somebody looks at one of the two, and what draws the picture is large. */
const PICTURE = { path: 'knowledge-bases/whole-graph/picture', load: async () => (await withLateTexts(import('./WholePicture.tsx'), 'bases.facts', 'bases.whole')).WholePicture }
const TABLE = { path: 'knowledge-bases/whole-graph/table', load: async () => (await withLateTexts(import('./WholeTable.tsx'), 'bases', 'bases.facts', 'bases.whole', 'files', 'inside', 'sending')).WholeTable }

/** What each part of the page gets. */
export interface OfWhole {
  area: AreaOfMe
  base: OneBase
  view: FactsView
  asked: Asked
  /** The filters as the Runtime takes them. */
  query: ReturnType<typeof queryOf>
  /** No filter takes anything away. */
  isAll: boolean
  /** Changes what is chosen. `isNew`: the button "back" of the browser comes here again. */
  go(change: Partial<Asked>, isNew?: boolean): void
  /** Takes all filters away. */
  showAll(): void
  /** Where one of the lists of the table is, with the same filters. `more`: and with these. */
  tableAt(list: List, shows?: Partial<Listed>, more?: Partial<Filter>): string
}

export function WholeFacts({ area, base, view, refresh, beside, children }: { area: AreaOfMe; base: OneBase; view: FactsView; /** Something is called otherwise from now on. */ refresh(): Promise<void>; /** Beside the choice of the view stands how one takes it along. */ beside: HTMLElement | null; /** Stands below what is worth a look. */ children: ReactNode }) {
  const { address } = useConsole()
  const { t } = useTexts()
  const place = usePlace()
  const asked = useMemo(() => askedIn(address.query()), [address, place])
  /** So many times somebody has asked to see a thing. The picture goes there again, also when it is the same one. */
  const [flights, setFlights] = useState(0)
  const go = (change: Partial<Asked>, isNew = false): void => {
    if (change.thing) setFlights(flights + 1)
    address.go(factsPath(area.id, base.id, '', wordsOfAsked({ ...asked, ...change })), isNew ? {} : { replace: true, isByPerson: false })
  }
  const of: OfWhole = {
    area, base, view, asked, query: queryOf(asked.filter), isAll: isEverything(asked.filter), go, showAll: () => go({ filter: EVERYTHING }),
    tableAt: (list, shows, more) => factsPath(area.id, base.id, '', { ...wordsOfAsked({ ...asked, view: 'table', filter: { ...asked.filter, ...more } }), ...listedWords(list, shows) }),
  }
  /** Goes up when somebody has decided something here, so that the picture is counted anew. */
  const [decided, setDecided] = useState(0)
  // the number above the picture grows while a model reads: as soon as it has read everything, the picture has the same facts
  const isReading = view.readings.some(({ state }) => state === 'open')
  const wasReading = useRef(isReading)
  useEffect(() => {
    if (wasReading.current && !isReading) setDecided((before) => before + 1)
    wasReading.current = isReading
  }, [isReading])
  const [way, setWay] = useState<Way | null>(null)
  const shot = useRef<Shot | null>(null)
  const isTable = asked.view === 'table'
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_23rem]">
      {beside && createPortal(<SaveWhole {...of} shot={isTable ? null : shot} />, beside)}
      <section aria-label={t(isTable ? 'bases.facts.view.table' : 'bases.facts.view.whole')} className="min-w-0 space-y-3 rounded-lg border bg-paper p-3 sm:p-4">
        <WholeFilters {...of} />
        {isTable ? <OpenPage key={decided} page={TABLE} {...of} /> : <OpenPage page={PICTURE} {...of} decided={decided} flights={flights} way={way} shot={shot} />}
      </section>
      <div className="min-w-0 space-y-5">
        <WorthALook {...of} decided={decided} onDecided={() => (setDecided(decided + 1), void refresh())}>
          <WayBetween {...of} decided={decided} onWay={setWay} />
        </WorthALook>
        {children}
      </div>
    </div>
  )
}
