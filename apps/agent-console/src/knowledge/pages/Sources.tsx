/** What a knowledge base reads by itself: its websites and its places in document systems, a new one (`/sources/new`), and what became of each page of one (`/sources/<id>`). */
import { useEffect, useId, useRef } from 'react'
import { isHere } from '../../pages/index.ts'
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
import { NewSource } from './NewSource.tsx'
import { SourceCard } from './SourceCard.tsx'
import { SourceReport } from './SourceReport.tsx'
import { RightsCome, SystemSources } from './SystemSources.tsx'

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

/** While a site is read, its numbers move. */
const [WHILE_READING_MS, USUAL_MS] = [3_000, 30_000]

function AllSources(of: OfBase) {
  const { area, base, known: ofBase, part } = of
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const known = useAnswer('knowledge_bases.sources', { params: { area: area.id, base: base.id } }, { every: (last) => (last?.sources.some(({ open }) => open !== null) ? WHILE_READING_MS : USUAL_MS) })
  const { sources } = known.data ?? {}
  const [websites, places] = [sources?.filter(isWebsite) ?? [], sources?.filter(isOfSystem) ?? []]
  const systems = systemsWithRights(texts, places)
  const mayStandOutside = isHere({ feature: 'outside_index' }, area)
  // a reading that has ended may have made another version
  const ended = sources?.map(({ id: one, last }) => `${one} ${last?.number ?? 0}`).join()
  const before = useRef(ended)
  const refresh = useRef(ofBase.refresh)
  refresh.current = ofBase.refresh
  useEffect(() => {
    if (before.current !== undefined && before.current !== ended) void refresh.current()
    before.current = ended
  }, [ended])
  // what a reading brought counts from the version on that is made of it, a moment after the reading
  const version = useRef(base.inUse)
  useEffect(() => {
    if (version.current !== base.inUse) void known.refresh()
    version.current = base.inUse
  }, [base.inUse])
  const one = sources?.find((source) => source.id === part)
  if (part === 'new' && base.may.set) return <NewSource {...of} sources={known} />
  if (part !== '' && part !== 'new') return <KnownPart known={known} isSecond>{one ? <SourceReport area={area} base={base} source={one} known={known} connections={known.data?.systems ?? null} /> : <Notice>{t('bases.sources.notThere')}</Notice>}</KnownPart>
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
