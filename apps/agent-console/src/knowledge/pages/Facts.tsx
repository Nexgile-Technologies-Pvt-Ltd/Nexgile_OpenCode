/** The facts that stand in the documents of a knowledge base (KBS-9, docs/agents/knowledge-facts.md): a question over several of them, the picture of one thing, and what a person has to look at. */
import { useMemo, useState } from 'react'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { factsPath } from '../address.ts'
import { type FactsAnswer, type FactsView, sourcesOf } from '../facts.ts'
import { AroundThing, FindThing } from './AroundThing.tsx'
import { AskFacts, useAskedFacts } from './AskFacts.tsx'
import type { OfBase } from './BasePage.tsx'
import { useFacts } from './fact-parts.tsx'
import { NextPair } from './SameNames.tsx'
import { Readings } from './Readings.tsx'

export function Facts(of: OfBase) {
  const { t } = useTexts()
  const known = useFacts(of.area.id, of.base.id)
  const { data: view } = known
  return (
    <section aria-label={t('bases.tab.facts')}>
      <KnownPart known={known}>
        {view && (
          <div className="space-y-5">
            <Chips area={of.area.id} base={of.base.id} view={view} />
            {view.links.length === 0 ? (
              <Begin area={of.area.id} base={of.base} view={view} />
            ) : (
              <>
                {view.may.ask && view.counts.approved > 0 && <Asking of={of} view={view} refresh={known.refresh} />}
                <Readings area={of.area.id} base={of.base} view={view} known={known} />
              </>
            )}
          </div>
        )}
      </KnownPart>
    </section>
  )
}

const CHIP = 'inline-flex min-h-7 max-w-full items-center rounded-2xl px-2.5 py-0.5 text-label font-medium pointer-coarse:min-h-11'

/** How many facts there are, of how many kinds, and what waits for a person. The last two lead there. */
function Chips({ area, base, view: { counts, kinds, may, isComparing } }: { area: string; base: string; view: FactsView }) {
  const { t, language } = useTexts()
  const number = (value: number): string => new Intl.NumberFormat(language).format(value)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={`${CHIP} bg-accent-tint text-accent`}>{t('bases.facts.count', { count: counts.approved, number: number(counts.approved) })}</span>
      {(kinds.length > 0 || may.set) && (
        <LinkButton to={factsPath(area, base, 'kinds')} className="min-h-7! rounded-2xl! px-2.5! py-0.5! pointer-coarse:min-h-11!">
          {t('bases.facts.kinds.count', { count: kinds.length })}
        </LinkButton>
      )}
      {counts.draft > 0 &&
        (may.ask ? (
          <LinkButton to={factsPath(area, base, 'waiting')} className="min-h-7! rounded-2xl! bg-info-tint! px-2.5! py-0.5! pointer-coarse:min-h-11!">
            {t('bases.facts.wait', { count: counts.draft, number: number(counts.draft) })}
          </LinkButton>
        ) : (
          <span className={`${CHIP} bg-info-tint`}>{t('bases.facts.wait', { count: counts.draft, number: number(counts.draft) })}</span>
        ))}
      {counts.gone > 0 && <span className={`${CHIP} bg-fill-selected`}>{t('bases.facts.gone.count', { count: counts.gone, number: number(counts.gone) })}</span>}
      {isComparing && <span className="text-label text-secondary">{t('bases.facts.comparing')}</span>}
    </div>
  )
}

/** Nothing there yet: what it is for, and what comes first. */
function Begin({ area, base, view }: { area: string; base: OfBase['base']; view: FactsView }) {
  const { t } = useTexts()
  return (
    <div className="max-w-prose space-y-3">
      <Notice title={t('bases.facts.begin')}>
        <p>{t('bases.facts.begin.more')}</p>
        {!view.may.set && <p>{t('bases.facts.begin.owner', { owner: base.owner })}</p>}
      </Notice>
      {view.may.set && (
        <LinkButton look="main" to={factsPath(area, base.id, 'kinds')}>
          {t('bases.facts.begin.go')}
        </LinkButton>
      )}
    </div>
  )
}

/** The question on one side, and on the other the picture of what it has gone over or of what somebody looks for. */
function Asking({ of: { area, base, me }, view, refresh }: { of: OfBase; view: FactsView; refresh(): Promise<void> }) {
  const { address } = useConsole()
  usePlace()
  const chosen = address.query().get('thing')
  const show = (thing: string): void => address.go(factsPath(area.id, base.id, '', { thing }))
  const asked = useAskedFacts(area.id, base.id, me, (answer) => {
    if (answer.path && answer.path.start.id !== chosen) address.go(factsPath(area.id, base.id, '', { thing: answer.path.start.id }), { replace: true, isByPerson: true })
  })
  const answer = asked.state?.isBusy === false ? asked.state.answer : null
  const thing = chosen ?? answer?.path?.start.id ?? null
  const way = useMemo(() => (answer === null || answer.path?.start.id !== thing ? NO_FACTS : [...sourcesOf(answer).values()].map(({ fact }) => fact)), [answer, thing])
  const [decided, setDecided] = useState(0)
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="min-w-0 space-y-5 lg:col-start-2 lg:row-start-1">
        <AskFacts area={area.id} base={base} view={view} asked={asked} onPress={show} />
        <NextPair area={area.id} base={base} view={view} onPress={show} onDecided={() => (setDecided(decided + 1), void refresh())} />
      </div>
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <FindThing key={`${thing === null}`} area={area.id} base={base.id} view={view} isOpen={thing === null} onChoose={show} />
        {thing !== null && <AroundThing key={`${thing} ${decided}`} area={area.id} base={base} view={view} thing={thing} way={way} onPress={show} />}
      </div>
    </div>
  )
}
const NO_FACTS: FactsAnswer['facts'] = []
