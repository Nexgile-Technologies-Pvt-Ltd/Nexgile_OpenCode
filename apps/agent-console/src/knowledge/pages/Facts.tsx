/** The facts that stand in the documents of a knowledge base (KBS-9, docs/agents/knowledge-facts.md): a question over several of them, the picture of one thing, and what a person has to look at. */
import { useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { factsPath } from '../address.ts'
import type { FactsView } from '../facts.ts'
import { askedIn, type View, VIEWS, wordsOfAsked } from '../whole/asked.ts'
import type { OfBase } from './BasePage.tsx'
import { mayMoveFacts, useFacts } from './fact-parts.tsx'
import { Readings } from './Readings.tsx'

/** It has much to say to an administrator, and nobody waits for it who asks a question. */
const WHERE = { path: 'knowledge-bases/where-facts-lie', load: async () => (await withLateTexts(import('./WhereFactsLie.tsx'), 'bases', 'bases.facts', 'bases.graph', 'changes')).WhereFactsLie }
/** Two views of the same facts, of which a page shows one: a question with the picture of one thing, and all of them at once, which draws, counts and filters. */
const ONE = { path: 'knowledge-bases/facts-of-one', load: async () => (await withLateTexts(import('./FactsOfOne.tsx'), 'bases', 'bases.facts', 'files', 'inside', 'sending')).FactsOfOne }
const WHOLE = { path: 'knowledge-bases/whole-graph', load: async () => (await withLateTexts(import('./WholeFacts.tsx'), 'bases', 'bases.facts', 'bases.whole', 'files', 'inside', 'sending')).WholeFacts }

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
        <OpenPage page={ONE} of={of} view={view} refresh={known.refresh}>
          {where}
        </OpenPage>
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
