/** The facts that stand in the documents of a knowledge base (KBS-9, docs/agents/knowledge-facts.md): a question over several of them, the picture of one thing, and what a person has to look at. */
import { type ReactNode, useMemo, useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { factsPath } from '../address.ts'
import { type FactsAnswer, type FactsView, isTheirs, sourcesOf, withTheirs } from '../facts.ts'
import { askedIn, type View, VIEWS, wordsOfAsked } from '../whole/asked.ts'
import { AroundThing, FindThing } from './AroundThing.tsx'
import { AskFacts, useAskedFacts } from './AskFacts.tsx'
import type { OfBase } from './BasePage.tsx'
import { mayMoveFacts, useFacts } from './fact-parts.tsx'
import { FactsPicture } from './FactsPicture.tsx'
import { NextPair } from './SameNames.tsx'
import { Readings } from './Readings.tsx'

/** It has much to say to an administrator, and nobody waits for it who asks a question. */
const WHERE = { path: 'knowledge-bases/where-facts-lie', load: async () => (await withLateTexts(import('./WhereFactsLie.tsx'), 'bases', 'bases.facts', 'bases.graph', 'changes')).WhereFactsLie }
/** All of them at once draws, counts and filters, and most people come here with a question about one thing. */
const WHOLE = { path: 'knowledge-bases/whole-graph', load: async () => (await withLateTexts(import('./WholeFacts.tsx'), 'bases', 'bases.facts', 'bases.whole', 'inside', 'sending')).WholeFacts }

export function Facts(of: OfBase) {
  const { t } = useTexts()
  const known = useFacts(of.area.id, of.base.id)
  const { data: view } = known
  return (
    <section aria-label={t('bases.tab.facts')}>
      <KnownPart known={known}>
        {view && <Loaded of={of} view={view} known={known} />}
      </KnownPart>
    </section>
  )
}

function Loaded({ of, view, known }: { of: OfBase; view: FactsView; known: Shown<FactsView> }) {
  const { area, base, me } = of
  const { address } = useConsole()
  usePlace()
  const asked = askedIn(address.query())
  /** Beside the choice of the view, where the whole graph puts how one takes it along. */
  const [besideViews, setBesideViews] = useState<HTMLElement | null>(null)
  // whoever may ask sees all facts too, also those that nobody has approved yet
  const mayView = view.may.ask && view.counts.approved + view.counts.draft > 0
  const isWhole = mayView && asked.view !== 'one'
  // a graph of the company can answer before anybody has read a fact out of a document
  const mayAsk = view.may.ask && (view.counts.approved > 0 || view.theirs !== null)
  const where = (mayMoveFacts(area.roles) || view.graph !== null || view.theirs !== null) && <OpenPage page={WHERE} area={area} base={base} me={me} view={view} refresh={known.refresh} />
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips area={area.id} base={base.id} view={view} />
        {mayView && (
          <div className="flex flex-wrap items-center gap-2">
            <WhichView chosen={asked.view} onChoose={(next) => address.go(factsPath(area.id, base.id, '', wordsOfAsked({ ...asked, view: next })))} />
            <div ref={setBesideViews} className="empty:hidden" />
          </div>
        )}
      </div>
      {isWhole && (
        <OpenPage page={WHOLE} area={area} base={base} view={view} refresh={known.refresh} beside={besideViews}>
          {where}
        </OpenPage>
      )}
      {mayAsk && !isWhole && (
        <Asking of={of} view={view} refresh={known.refresh}>
          {where}
        </Asking>
      )}
      {view.links.length === 0 ? <Begin area={area.id} base={base} view={view} /> : !isWhole && <Readings area={area.id} base={base} view={view} known={known} />}
      {!mayAsk && !isWhole && <div className="max-w-100 empty:hidden">{where}</div>}
    </div>
  )
}

/** One thing with what lies around it, or all of them. What somebody has chosen in the one stays in the others. */
function WhichView({ chosen, onChoose }: { chosen: View; onChoose(view: View): void }) {
  const { t } = useTexts()
  return <Segments label={t('bases.facts.view')} field="view" options={VIEWS.map((id) => ({ id, name: t(`bases.facts.view.${id}`) }))} chosen={chosen} onChoose={onChoose} />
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

/** The question on one side, and on the other the picture of what it has gone over or of what somebody looks for. `children`: what stands below the question. */
function Asking({ of: { area, base, me }, view: own, refresh, children }: { of: OfBase; view: FactsView; refresh(): Promise<void>; children: ReactNode }) {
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
        {thing !== null && (isTheirs(thing) ? <FactsPicture map={view} centre={start!} around={NO_FACTS} way={way} more={0} onPress={show} /> : <AroundThing key={`${thing} ${decided}`} area={area.id} base={base} view={view} thing={thing} way={way} onPress={show} />)}
      </div>
      <div className="min-w-0 empty:hidden lg:col-start-2 lg:row-start-2">{children}</div>
    </div>
  )
}
const NO_FACTS: FactsAnswer['facts'] = []
