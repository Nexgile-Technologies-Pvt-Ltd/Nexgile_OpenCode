/** What became of each page of a website, or of each file of a document system, with the last reading, the last readings, and the way back for a page that somebody has taken out. */
import { useId, useRef } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { type Shown, useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Cell, Row, RowName, Table } from '../../ui/Table.tsx'
import { momentIn } from '../../ui/time.ts'
import { basePath, documentPath, sourcePath } from '../address.ts'
import type { SystemConnection } from '../document-systems.ts'
import { CHANGED, GROUP_TONES, groupName, GROUPS, isOfSystem, isWebsite, type NoBrowser, type PageGroup, type Reading, type Report, type ReportedPage, secondWayText, type Source, tookText, whyOfPage, whyOfReading } from '../sources.ts'
import { systemCalled } from '../systems.ts'
import { makerName } from '../words.ts'
import { useAct } from './act.tsx'
import { HowPagesAreRead } from './HowPagesAreRead.tsx'
import { Counts, type OfSource, SourceHead } from './SourceCard.tsx'
import { SystemForm } from './SystemForm.tsx'
import { useAskAgain } from './use-ask-again.ts'

const [ON_A_PAGE, READINGS] = [50, 10]
const NEWS = { path: 'knowledge-bases/news-of-source', load: async () => (await withLateTexts(import('./SourceNews.tsx'), 'bases', 'bases.sources', 'bases.sources.news', 'files', 'inside', 'sending')).NewsOfSource }
const isGroup = (word: string): word is PageGroup => (GROUPS as readonly string[]).includes(word)

/** `connections`: to document systems, for whoever may choose a place in them. */
/** `noBrowser`: why no page can be opened in one here. */
export function SourceReport({ connections, noBrowser, ...of }: OfSource & { connections: readonly SystemConnection[] | null; noBrowser: NoBrowser }) {
  const { area, base, source } = of
  const { t } = useTexts()
  return (
    <div className="space-y-6">
      <div>
        <Link to={basePath(area.id, base.id, 'sources')} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
          <span aria-hidden>←</span> {t('bases.tab.sources')}
        </Link>
        <section aria-labelledby={`source-${source.id}`} data-source={source.id} className="space-y-3 rounded-lg border bg-paper px-4 py-4">
          <SourceHead {...of} level="h2" isOpen />
          <Counts {...of} isReport />
          {isOfSystem(source) && source.may.set && <SystemForm {...of} source={source} connections={connections} />}
        </section>
      </div>
      {isOfSystem(source) && <OpenPage page={NEWS} area={area} base={base} source={source} known={of.known} />}
      {isWebsite(source) && source.may.set && <HowPagesAreRead {...of} source={source} noBrowser={noBrowser} />}
      {source.last ? <Pages {...of} /> : <p className="text-label">{t('bases.sources.report.notYet')}</p>}
      <Readings area={area} base={base} source={source} />
    </div>
  )
}

function Pages({ area, base, source, known: ofSources }: OfSource) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const isThere = isOfSystem(source)
  const isOfFiles = isThere && !systemCalled(source.kind).isOfPages
  const id = useId()
  const asked = address.query()
  const [search, after] = [asked.get('search') ?? '', asked.get('after') ?? '']
  const show = asked.get('show') ?? 'all'
  const groups = show.split(',').filter(isGroup)
  const query = { limit: ON_A_PAGE, ...(groups.length > 0 && { group: groups.join(',') }), ...(show === 'marked' && { marked: 'true' as const }), ...(search !== '' && { search }), ...(after !== '' && { after }) }
  const params = { area: area.id, base: base.id, source: source.id }
  // the next reading has another report
  const known = useAnswer('knowledge_bases.source_pages', { params, query }, { every: source.open ? 5_000 : 30_000 })
  useAskAgain(`${source.last?.number ?? 0} ${base.inUse}`, known.refresh)
  const question = JSON.stringify([show, search, after])
  const before = useRef<{ question: string; known: typeof known } | null>(null)
  if (known.data) before.current = { question, known }
  const { data } = known
  const go = (next: { show?: string; search?: string; after?: string }): void => address.go(sourcePath(area.id, base.id, source.id, { show, search, ...next }))
  const all = Object.values(data?.groups ?? {}).reduce((sum, count) => sum + count, 0)
  const isLong = useIsLong(search !== '' || all > 10)
  const nothing = nothingOn(t, after, t('bases.sources.report.found', { count: 0 }))
  const ways: Array<{ show: string; name: string; count: number }> = data
    ? [
        { show: 'all', name: t('bases.sources.report.all'), count: all },
        { show: CHANGED.join(','), name: t('bases.sources.report.changed'), count: CHANGED.reduce((sum, group) => sum + (data.groups[group] ?? 0), 0) },
        ...GROUPS.map((group) => ({ show: group, name: groupName({ t }, group, isThere), count: data.groups[group] ?? 0 })).filter(({ show: one, count }) => count > 0 || one === show),
        ...(data.marked > 0 || show === 'marked' ? [{ show: 'marked', name: t('bases.sources.report.marked'), count: data.marked }] : []),
      ]
    : []
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t(isOfFiles ? 'bases.sources.report.files' : 'bases.sources.report')}
      </h2>
      {ways.length > 0 && (
        <nav aria-label={t('bases.sources.report.ways')} className="mb-3 flex flex-wrap gap-1.5 text-label">
          {ways.map(({ show: one, name, count }) => (
            <Link key={one} to={sourcePath(area.id, base.id, source.id, { show: one, search })} {...(one === show && { 'aria-current': 'true' as const })} className="inline-flex min-h-8 items-center gap-1.5 rounded-2xl border px-3 aria-[current]:border-control aria-[current]:bg-accent-tint aria-[current]:font-semibold hover:bg-fill-hover pointer-coarse:min-h-11">
              {name} <span className="tabular-nums text-secondary">{count}</span>
            </Link>
          ))}
        </nav>
      )}
      {isLong && (
        <ListForm values={{ search }} from={after} found={data ? { count: data.pages.length, hasMore: data.next !== null, nothing } : null} send={t('bases.documents.go')} onSend={(values) => go({ search: values.search ?? '' })}>
          <ListField label={t(isThere ? 'bases.sources.report.search.there' : 'bases.sources.report.search')} className="min-w-0 flex-1 basis-56 sm:max-w-90">
            <input name="search" type="search" maxLength={200} defaultValue={search} className={FIELD} />
          </ListField>
        </ListForm>
      )}
      <KnownPart known={known} isSecond>
        {data && data.pages.length === 0 && <p className="text-label">{show === CHANGED.join(',') && search + after === '' ? t('bases.sources.report.same') : nothing}</p>}
        {data && data.pages.length > 0 && (
          <Table
            label={t(isOfFiles ? 'bases.sources.report.files' : 'bases.sources.report')}
            {...(!isThere && { look: 'many' as const })}
            columns={[
              { id: 'page', name: t(isOfFiles ? 'bases.sources.column.file' : 'bases.sources.column.page') }, { id: 'what', name: t('bases.sources.column.what'), className: isThere ? 'sm:w-2/5' : 'w-3/10' },
              // a document system gives its files in one way only
              ...(isThere ? [] : [{ id: 'read', name: t('bases.sources.column.read'), className: 'w-28' }, { id: 'took', name: t('bases.sources.column.took'), className: 'w-20' }, { id: 'why', name: t('bases.sources.column.why'), className: 'w-1/6' }]),
              { id: 'version', name: t('bases.version.column'), className: isThere ? 'sm:w-32' : 'w-24' },
            ]}
          >
            {data.pages.map((page) => (
              <PageRow key={page.address} area={area} base={base} source={source} page={page} known={known} refresh={ofSources.refresh} />
            ))}
          </Table>
        )}
        <ListPages
          label={t('bases.sources.report.pages')}
          back={after === '' ? null : { text: t('bases.sources.report.first'), go: () => go({ after: '' }) }}
          on={data?.next ? { text: t('bases.sources.report.next'), go: () => go({ after: data.next! }) } : null}
        />
      </KnownPart>
    </section>
  )
}

const outside = 'underline underline-offset-2 wrap-anywhere'
const Outside = ({ to }: { to: string }) => (
  <a href={to} target="_blank" rel="noreferrer" className={outside}>
    <bdi>{visible(to)}</bdi>
  </a>
)
/** The pages of which the base has a document. */
const THERE: ReadonlySet<PageGroup> = new Set(['new', 'changed', 'same', 'missing'])

function PageRow({ area, base, source, page, known, refresh }: Pick<OfSource, 'area' | 'base' | 'source'> & { page: ReportedPage; known: Shown<Report>; refresh(): Promise<void> }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const act = useAct(known)
  const { address, title, group, sameAs, leadsTo, foundOn, status, missed, marks, change, leftOutBy } = page
  const isThere = isOfSystem(source)
  const why = whyOfPage(texts, page.why, isThere)
  const isTakenOut = page.why === 'person'
  // a version that waits for its owner is not the one that answers, and whoever looks at the report brings documents
  const to = documentPath(area.id, base.id, { name: address, version: base.latest === base.inUse ? null : base.latest })
  return (
    <Row data-page={address}>
      <RowName className="leading-6">
        {THERE.has(group) && base.latest > 0 ? (
          <Link to={to} className="font-medium underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            <bdi>{visible(title ?? address)}</bdi>
          </Link>
        ) : (
          title !== null && (
            <span className="font-medium">
              <bdi>{visible(title)}</bdi>
            </span>
          )
        )}
        {isThere ? (
          <span className="block text-secondary">
            {page.folder !== null && (
              <>
                <bdi>{visible(page.folder)}</bdi>
                {page.url !== null && ' · '}
              </>
            )}
            {page.url !== null && (
              <a href={page.url} target="_blank" rel="noreferrer" aria-label={t('bases.sources.report.original.of', { title: visible(title ?? '') })} className={outside}>
                {t('bases.document.original')}
              </a>
            )}
          </span>
        ) : (
          <span className="block text-secondary">
            <Outside to={address} />
          </span>
        )}
        {foundOn !== null && group !== 'same' && (
          <span className="block text-secondary">
            {t('bases.sources.report.foundOn')} <Outside to={foundOn} />
          </span>
        )}
      </RowName>
      <Cell className="leading-6 @max-xl:pt-2">
        <Pill tone={GROUP_TONES[group]}>{groupName({ t }, group, isThere)}</Pill>
        {why !== null && (
          <p className="mt-1">
            {why}
            {status !== null && status >= 400 && ` (${status})`}
          </p>
        )}
        {group === 'left_out' && why === null && <p className="mt-1">{t('bases.sources.report.comesBack')}</p>}
        {sameAs !== null && (
          <p className="mt-1">
            {t(group === 'moved' ? 'bases.sources.report.movedTo' : 'bases.sources.report.sameAs')} <Outside to={sameAs} />
          </p>
        )}
        {leadsTo !== null && sameAs === null && (
          <p className="mt-1">
            {t('bases.sources.report.leadsTo')} <Outside to={leadsTo} />
          </p>
        )}
        {group === 'missing' && <p className="mt-1 text-secondary">{t('bases.sources.report.missed', { count: missed })}</p>}
        {marks.length > 0 && <p className="mt-1 font-medium text-destructive">{t('bases.sources.report.mark')}</p>}
        {isTakenOut && (
          <div className="mt-1 space-y-2">
            {leftOutBy !== null && <p className="text-secondary">{t('bases.sources.report.leftOutBy', { who: visible(leftOutBy.name ?? leftOutBy.id) })}</p>}
            <Button
              disabled={act.isBusy}
              aria-label={t('bases.sources.report.takeAgain.of', { page: visible(title ?? address) })}
              onClick={() =>
                void act.run(() => client('knowledge_bases.take_page_again', { params: { area: area.id, base: base.id, source: source.id }, body: { address } }).then(refresh), {
                  isDone: ({ pages }) => !pages.some((one) => one.address === address && one.why === 'person'),
                  said: t('bases.sources.report.takeAgain.said'),
                })
              }
            >
              {t('bases.sources.report.takeAgain')}
            </Button>
            {act.trouble}
          </div>
        )}
      </Cell>
      {!isThere && <HowRead page={page} />}
      <Cell of="version" className={change === null ? (isThere ? '@max-xl:hidden' : '@max-4xl:hidden') : '@max-xl:pt-1.5'}>
        {change !== null && (
          <>
            <Link to={basePath(area.id, base.id, 'versions', { from: change - 1, to: change })} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
              {t('bases.version.short', { version: change })}
            </Link>
            {group === 'changed' && change > 1 && (
              <Link to={documentPath(area.id, base.id, { name: address, version: change, from: change - 1 })} className="mt-1 block underline underline-offset-2 pointer-coarse:min-h-11">
                {t('bases.sources.report.different')}
              </Link>
            )}
          </>
        )}
      </Cell>
    </Row>
  )
}

/** Of these there is a text. */
const READ: ReadonlySet<PageGroup> = new Set(['new', 'changed', 'same', 'double', 'moved', 'left_out'])

/** In which way it was read, how long that took, and why a second way was tried. */
function HowRead({ page: { group, how } }: { page: ReportedPage }) {
  const texts = useTexts()
  const { t } = texts
  if (how === null) return READ.has(group) ? <><Cell>{null}</Cell><Cell>{null}</Cell><Cell>{null}</Cell></> : <><Cell of="read"><span className="text-destructive">{t('bases.sources.read.not')}</span></Cell><Cell>{null}</Cell><Cell>{null}</Cell></>
  const { way, refused = [], isWhole = true } = how
  const said = [secondWayText(texts, how), !isWhole && t('bases.sources.second.notWhole.short'), refused.length > 0 && t('bases.sources.second.wanted', { hosts: refused.map(visible).join(', ') })].filter(Boolean)
  return (
    <>
      <Cell of="read" className="leading-6">
        {t(`bases.sources.way.${way}`)}
        {!READ.has(group) && <span className="block text-destructive">{t('bases.sources.read.not')}</span>}
      </Cell>
      <Cell of="took" className="leading-6 tabular-nums">
        <span className="whitespace-nowrap">{tookText(texts, how)}</span>
      </Cell>
      <Cell of="why" className="leading-6">
        {said.length > 0 ? said.map((one) => <span key={String(one)} className="block">{one}</span>) : null}
      </Cell>
    </>
  )
}

function Readings({ area, base, source }: Pick<OfSource, 'area' | 'base'> & { source: Source }) {
  const texts = useTexts()
  const { t, language } = texts
  const id = useId()
  const known = useAnswer('knowledge_bases.source_readings', { params: { area: area.id, base: base.id, source: source.id }, query: { limit: READINGS } }, { every: source.open ? 5_000 : 30_000 })
  useAskAgain(source.last?.number ?? 0, known.refresh)
  const { readings = [] } = known.data ?? {}
  const what = ({ state, pages, change }: Reading): string => {
    if (state === 'open') return t('bases.sources.reading.open')
    const parts = CHANGED.flatMap((group) => (pages?.[group] ? [t(`bases.sources.count.${group}`, { count: pages[group] })] : []))
    if (parts.length > 0) return new Intl.ListFormat(language, { type: 'unit' }).format(parts)
    // pages that the settings do not take any more
    if (state !== 'done') return ''
    if (change !== null) return t('bases.sources.reading.leftOut')
    // rights that somebody changed there are in no version, so whoever waits for them has to see that they were asked for
    return t(isOfSystem(source) && source.system.rights === 'there' ? 'bases.sources.reading.sameRights' : 'bases.sources.reading.same')
  }
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('bases.sources.readings')}
      </h2>
      <KnownPart known={known} isSecond>
        {readings.length > 0 && (
          <Table label={t('bases.sources.readings')} columns={[{ id: 'at', name: t('bases.sources.reading.at') }, { id: 'what', name: t('bases.sources.reading.what') }, { id: 'version', name: t('bases.version.column'), className: 'sm:w-32' }]}>
            {readings.map((reading) => (
              <Row key={reading.number} data-reading={String(reading.number)}>
                <RowName>
                  <span className="font-medium">{momentIn(language, Date.parse(reading.begunAt), base.timeZone)}</span>
                  <span className="block text-secondary">{reading.by === null || reading.by.kind === 'system' ? t('bases.sources.reading.itself') : t('bases.sources.reading.by', { who: makerName(texts, reading.by) })}</span>
                </RowName>
                <Cell className="@max-xl:pt-1.5">
                  {reading.state !== 'open' && reading.state !== 'done' && <p className={reading.state === 'failed' ? 'font-medium text-destructive' : ''}>{whyOfReading(texts, reading, isOfSystem(source))}</p>}
                  {what(reading) !== '' && <p>{what(reading)}</p>}
                </Cell>
                <Cell of="version" className={reading.change === null ? '@max-xl:hidden' : '@max-xl:pt-1.5'}>
                  {reading.change !== null && (
                    <Link to={basePath(area.id, base.id, 'versions', { from: reading.change - 1, to: reading.change })} className="underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
                      {t('bases.version.short', { version: reading.change })}
                    </Link>
                  )}
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </KnownPart>
    </section>
  )
}
