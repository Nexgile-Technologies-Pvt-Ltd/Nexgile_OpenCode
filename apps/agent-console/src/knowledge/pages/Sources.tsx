/** What a knowledge base reads by itself: its websites and its places in document systems, a new one (`/sources/new`), and what became of each page of one (`/sources/<id>`). */
import { useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { isHere } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { sourcePath } from '../address.ts'
import { systemsWithRights } from '../document-systems.ts'
import { isOfSystem, isWebsite } from '../sources.ts'
import { listOf, standsOutside } from '../words.ts'
import type { OfBase } from './BasePage.tsx'
import { StandsOutside, WhereIndexIs } from './IndexPlace.tsx'
import { SourceCard } from './SourceCard.tsx'
import { RightsCome, SystemSources } from './SystemSources.tsx'
import { useAskAgain } from './use-ask-again.ts'

/** The form for another one and the page of one of them, which the list does not need. */
const NEW = { path: 'knowledge-bases/new-source', load: async () => (await withLateTexts(import('./NewSource.tsx'), 'bases', 'bases.sources', 'files', 'inside', 'sending')).NewSource }
const ONE = { path: 'knowledge-bases/one-source', load: async () => (await withLateTexts(import('./SourceReport.tsx'), 'bases', 'bases.sources', 'files', 'inside', 'sending')).SourceReport }
/** What is new in the places comes a moment after them. */
const NEWS = { path: 'knowledge-bases/news-of-sources', load: async () => (await withLateTexts(import('./SourceNews.tsx'), 'bases', 'bases.sources', 'bases.sources.news', 'files', 'inside', 'sending')).NewsOfSources }

export function Sources(of: OfBase) {
  const { base } = of
  const { t, language } = useTexts()
  if (!base.may.change) return <Notice>{t('bases.sources.notYours', { roles: listOf(language, [base.owner, ...base.editors]) })}</Notice>
  if (standsOutside(base))
    return (
      <div className="space-y-4">
        <StandsOutside area={of.area} base={base} hasIndex={false} />
        <WhereIndexIs area={of.area} base={base} />
      </div>
    )
  return <AllSources {...of} />
}

/** While a site is read, its numbers move. Whoever has asked for notices waits for what comes of it. */
const [WHILE_READING_MS, USUAL_MS] = [3_000, 30_000]

function AllSources(of: OfBase) {
  const { area, base, known: ofBase, part } = of
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const known = useAnswer('knowledge_bases.sources', { params: { area: area.id, base: base.id } }, { every: (last) => (last?.sources.some((source) => source.open !== null || (isOfSystem(source) && source.news?.state === 'asked')) ? WHILE_READING_MS : USUAL_MS) })
  const { sources } = known.data ?? {}
  const [websites, places] = [sources?.filter(isWebsite) ?? [], sources?.filter(isOfSystem) ?? []]
  const systems = systemsWithRights(texts, places)
  const mayStandOutside = isHere({ feature: 'outside_index' }, area)
  // a reading that has ended may have made another version
  useAskAgain(sources?.map(({ id: one, last }) => `${one} ${last?.number ?? 0}`).join(), ofBase.refresh)
  // what a reading brought counts from the version on that is made of it, a moment after the reading
  useAskAgain(base.inUse, known.refresh)
  const one = sources?.find((source) => source.id === part)
  if (part === 'new' && base.may.set) return <OpenPage page={NEW} {...of} sources={known} />
  if (part !== '' && part !== 'new') return <KnownPart known={known} isSecond>{one ? <OpenPage page={ONE} key={one.id} area={area} base={base} source={one} known={known} connections={known.data?.systems ?? null} noBrowser={known.data?.noBrowser ?? null} /> : <Notice>{t('bases.sources.notThere')}</Notice>}</KnownPart>
  return (
    <section aria-labelledby={id} data-tour-at="sources" className="space-y-4">
      <h2 id={id} className="sr-only">
        {t('bases.tab.sources')}
      </h2>
      <KnownPart known={known} isSecond>
        {sources?.length === 0 && (
          <div className="max-w-3xl space-y-3 rounded-lg border bg-paper px-4 py-4">
            <h3 className="text-label-lg font-semibold">{t('bases.sources.none')}</h3>
            <p className="max-w-prose text-label text-secondary">{t('bases.sources.none.more')}</p>
            {base.may.set ? <LinkButton to={sourcePath(area.id, base.id, 'new')}>{t('bases.sources.first')}</LinkButton> : <p className="text-label">{t('bases.sources.none.owner', { owner: base.owner })}</p>}
          </div>
        )}
        {websites.length > 0 && <ul className="space-y-4">{websites.map((source) => <SourceCard key={source.id} area={area} base={base} source={source} known={known} />)}</ul>}
        {places.length > 0 && <SystemSources area={area} base={base} sources={places} />}
        {places.length > 0 && <OpenPage page={NEWS} area={area} base={base} sources={places} known={known} />}
      </KnownPart>
      {(systems !== null || mayStandOutside) && (
        <div className={systems !== null && mayStandOutside ? 'grid gap-4 lg:grid-cols-2' : ''}>
          {systems !== null && <RightsCome systems={systems} />}
          {mayStandOutside && <WhereIndexIs area={area} base={base} />}
        </div>
      )}
    </section>
  )
}
