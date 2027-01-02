/**
 * The answers that people kept, `/o/:orgSlug/agents/data` and `…/data/:pageId` (WIS-5, docs/cloud/data-questions.md): those of the databases that this person may ask.
 * A page of another database is not there for them, and nothing says that it is.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import type { DataPageEntry } from '@nexgile/platform-client'
import { memberAllows } from '@nexgile/platform-client'
import { hintRoom } from '../../languages/hint-room'
import { formatDate, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import type { ShellPageProps } from '../../shell/routes'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { coworkPath } from '../agents/agents-model'
import { BackToCowork } from '../BackToCowork'
import { KnowledgeGuide } from '../KnowledgeGuide'
import { CARD, FIELD, GUIDE_LINK } from '../looks'
import { useRows } from '../use-rows'
import { dataSettingsPath } from './paths'
import { databasesOf, type KeptPlace, pageOf } from './kept'
import { keptPagesPath } from './kept-path'
import { OneKeptPage } from './KeptPage'
import { NotRead } from './parts'
import { dataProblem } from './words'

const PAGE = 'mx-auto flex w-full min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5'
const REFRESH_MS = 60_000

function Answers({ rest }: { rest: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const [isOff, setOff] = useState(false)
  const onOff = useCallback((error: unknown) => {
    if (!dataProblem(error).isOff) return
    setOff(true)
    void flagsStore.load(orgId)
  }, [orgId])
  if (isOff) return <FeatureDisabledPage flag="cloud.data_agent" />
  const { pageId, isWrong } = pageOf(rest)
  const place: KeptPlace = { client: platform, orgId, slug }
  return (
    <div className={`${PAGE} ${pageId ? 'max-w-[72rem]' : 'max-w-[100rem]'}`} data-answers-area="">
      {!memberAllows(org, 'data.ask')
        ? <><BackToCowork slug={slug} /><NotForViewers /></>
        : pageId !== null
          ? <OneKeptPage key={pageId} place={place} pageId={pageId} onOff={onOff} back={<ShellLink href={keptPagesPath(slug)} className={PROJECT_BACK} data-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.titles.dataPages')}</ShellLink>} />
          : <AnswersList place={place} isWrongAddress={isWrong} onOff={onOff} />}
    </div>
  )
}

function NotForViewers() {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <header className="flex flex-col gap-1" data-may-not-ask="">
      <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.titles.dataPages')}</h1>
      <p className={PAGE_DESCRIPTION}>{t('web.data.pages.notForViewers')}</p>
    </header>
  )
}

function AnswersList({ place: { client, orgId, slug }, isWrongAddress, onOff }: { place: KeptPlace; isWrongAddress: boolean; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [asked, setAsked] = useState('')
  const [words, setWords] = useTypedSearch(asked, setAsked)
  const rows = useRows<DataPageEntry>(`${orgId}|${asked}`, (page, signal) => client.call('data.pages', { params: { orgId }, query: { ...page, ...(asked && { query: asked }) } }, { signal }), ({ id }) => id)
  const { items, error } = rows
  usePeriodicRefresh(() => { if (!rows.reading) rows.again() }, REFRESH_MS)
  useEffect(() => { if (error !== null) onOff(error) }, [error, onOff])
  const isNone = items?.length === 0 && !rows.isOther
  return (
    <>
      <ShellLink href={coworkPath(slug)} className={PROJECT_BACK} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.data.pages.back')}</ShellLink>
      <header className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.titles.dataPages')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('web.data.pages.about')}</p>
      </header>
      {isWrongAddress && <Notice>{t('web.data.page.gone')}</Notice>}
      <section aria-label={t('web.titles.dataPages')} className={`${CARD} flex flex-col`}>
        {(items === null || items.length > 0 || asked !== '' || words !== '') && (
          <search className="relative m-3 flex sm:m-4 sm:w-80" style={hintRoom(t('web.data.pages.find'))}>
            <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
            <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.data.pages.find')} placeholder={t('web.data.pages.find')} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8 max-sm:h-11`} data-find-page="" />
          </search>
        )}
        {error !== null && <div className="px-4 pb-4"><NotRead error={error} reading={rows.reading} onRetry={rows.again} /></div>}
        {items === null && error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.data.reading')} /></div>}
        {isNone && (asked !== ''
          ? <p role="status" className="border-t border-border px-4 py-6 text-label text-secondary" data-nothing-found="">{t('web.data.pages.nothing')}</p>
          : (
            <div className="flex flex-col items-start gap-3 px-5 py-8" data-no-page="">
              <h2 className="text-label-lg font-semibold">{t('web.data.pages.none')}</h2>
              <p className="max-w-3xl text-label text-secondary">{t('web.data.pages.noneAbout')}</p>
              <ShellLink href={dataSettingsPath(slug)} className={GUIDE_LINK}>{t('web.data.pages.databases')}</ShellLink>
            </div>
          ))}
        {items && items.length > 0 && <ul role="list" aria-busy={rows.isOther || undefined} className={`flex flex-col border-t border-border ${rows.isOther ? 'opacity-60' : ''}`} data-pages={items.length}>{items.map((entry) => <Entry key={entry.id} entry={entry} href={keptPagesPath(slug, entry.id)} />)}</ul>}
        {rows.isMore && !rows.isOther && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
            <SecondaryButton onClick={rows.more} disabled={rows.reading} data-more="">{t('web.data.pages.more')}</SecondaryButton>
            {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
          </div>
        )}
      </section>
      <KnowledgeGuide part="answers" />
    </>
  )
}

function Entry({ entry: { id, title, connection, sources, createdBy, createdAt, schedules }, href }: { entry: DataPageEntry; href: string }) {
  const { t } = useTranslation()
  return (
    <li className="relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-3 first:border-t-0 hover:bg-fill-hover" data-page={id}>
      <span className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
        <ShellLink href={href} className="text-label font-medium outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset" {...nameProps(title, 120)} />
        <span className="text-label-sm text-secondary wrap-anywhere">{t(createdBy.name === null ? 'web.data.pages.ofNobody' : 'web.data.pages.of', { database: databasesOf({ connection, sources }), name: createdBy.name ?? '', date: formatDate(createdAt) })}</span>
      </span>
      {schedules > 0 && <span className="rounded-full bg-accent-tint px-2 py-0.5 text-caption font-medium text-accent">{t('web.data.pages.schedules', { count: schedules, number: formatNumber(schedules) })}</span>}
    </li>
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function AnswersPage({ params }: ShellPageProps) {
  return <Answers key={useCurrentOrg().orgId} rest={params['*'] ?? ''} />
}
