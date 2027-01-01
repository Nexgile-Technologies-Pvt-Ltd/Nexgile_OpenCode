/** The facts of a knowledge base, one thing at a time (KBS-9): a question over several of them on one side, and on the other the picture of what it has gone over or of what somebody looks for. */
import { type ReactNode, useMemo, useState } from 'react'
import { isHere } from '../../pages/index.ts'
import { useConsole, usePlace } from '../../state/console.tsx'
import { factsPath } from '../address.ts'
import { type FactsAnswer, type FactsView, isTheirs, sourcesOf, withTheirs } from '../facts.ts'
import { AroundThing, FindThing } from './AroundThing.tsx'
import { AskFacts, useAskedFacts } from './AskFacts.tsx'
import type { OfBase } from './BasePage.tsx'
import { FactsPicture } from './FactsPicture.tsx'
import { NextPair } from './SameNames.tsx'

const NO_FACTS: FactsAnswer['facts'] = []

/** `children`: what stands below the question. */
export function FactsOfOne({ of: { area, base, me }, view: own, refresh, children }: { of: OfBase; view: FactsView; refresh(): Promise<void>; children: ReactNode }) {
  const { address } = useConsole()
  usePlace()
  const view = useMemo(() => withTheirs(own), [own])
  const chosen = address.query().get('thing')
  const show = (thing: string): void => address.go(factsPath(area.id, base.id, '', { thing }))
  const asked = useAskedFacts(area.id, base.id, me, (answer) => {
    if (answer.path && answer.path.start.id !== chosen) address.go(factsPath(area.id, base.id, '', { thing: answer.path.start.id }), { replace: true, isByPerson: true })
  })
  const answer = asked.state?.isBusy === false ? asked.state.answer : null
  const start = answer?.path?.start ?? null
  // a node of the company is in the middle only as long as its answer is there: the base has nothing more about it
  const thing = chosen !== null && (!isTheirs(chosen) || chosen === start?.id) ? chosen : (start?.id ?? null)
  const way = useMemo(() => (answer === null || answer.path?.start.id !== thing ? NO_FACTS : [...sourcesOf(answer).values()].map(({ fact }) => fact)), [answer, thing])
  const [decided, setDecided] = useState(0)
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] lg:items-start xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="min-w-0 space-y-5 lg:col-start-2 lg:row-start-1">
        <AskFacts area={area.id} base={base} view={view} asked={asked} onPress={show} />
        <NextPair area={area.id} base={base} view={view} onPress={show} onDecided={() => (setDecided(decided + 1), void refresh())} />
      </div>
      <div className="min-w-0 empty:hidden lg:col-start-1 lg:row-span-2 lg:row-start-1">
        {own.counts.approved > 0 && <FindThing key={`${thing === null}`} area={area.id} base={base.id} view={view} isOpen={thing === null} onChoose={show} />}
        {thing !== null && (isTheirs(thing) ? <FactsPicture map={view} centre={start!} around={NO_FACTS} way={way} more={0} onPress={show} /> : <AroundThing key={`${thing} ${decided}`} area={area.id} base={base} view={view} thing={thing} way={way} hasMap={isHere({ feature: 'across' }, area)} onPress={show} />)}
      </div>
      <div className="min-w-0 empty:hidden lg:col-start-2 lg:row-start-2">{children}</div>
    </div>
  )
}
