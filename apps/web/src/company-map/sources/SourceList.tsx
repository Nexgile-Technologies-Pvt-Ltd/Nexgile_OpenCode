/** The list of the sources (CMP-3): each one with its system, who reaches it, when it was read, how many entries stand on it, and how it is. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Waypoints } from 'lucide-react'
import type { CompanySource } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { NotRead, Pill } from '../../cloud/data/parts'
import { loadWords } from '../../cloud/data/words'
import { LINK } from '../../cloud/looks'
import { useRows } from '../../cloud/use-rows'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ListEmpty, ListSearch } from '../../settings/components/SettingsList'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useSettled } from '../../settings/components/use-settled'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { InHead } from '../in-head'
import { sourcesPath } from '../paths'
import { AppsPanel } from './AppsPanel'
import { badgeOf } from './changes'
import { Changes, ChangesPill, useChanges } from './ChangesCard'
import { PaperChanges } from './PaperChangesCard'
import { ConnectChoice } from './ConnectChoice'
import { Entries } from './Entries'
import { NotesCard } from '../notes/NotesCard'
import { FoundCard } from './FoundCard'
import { MayNotAsk } from './MayNotAsk'
import { isInCowork, isInRuntime, placeOfWay, reachedBy, sourceProblem, stateOf, stateOfWay, systemWords } from './words'

/** A source that goes away is said within a minute: a Runtime takes up to 45 seconds of it to notice and to tell. */
export const REREAD_MS = 10_000
const SEARCH_FROM = 8
const CELL = 'px-3 py-3 align-top @max-[44rem]:p-0'
/** On a phone a source is some lines of text, and its facts stand one behind the other. */
const NEXT = `${CELL} @max-[44rem]:inline @max-[44rem]:before:text-tertiary @max-[44rem]:before:content-['_·_']`
const HEAD = 'px-3 py-2 text-start text-label-sm font-medium text-secondary'

interface About {
  total: number
  waiting: number
  manages: boolean
}

export function SourceList({ isShown, onOff }: { isShown: boolean; onOff(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const id = useId()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [about, setAbout] = useState<About | null>(null)
  const [isConnecting, setConnecting] = useState(false)
  const rows = useRows<CompanySource>(`${orgId}|${query}`, async (page, signal) => {
    try {
      const answer = await platform.call('companySources.list', { params: { orgId }, query: { ...page, ...(query !== '' && { query }) } }, { signal })
      setAbout({ total: answer.total, waiting: answer.waiting ?? 0, manages: answer.may.manage })
      return answer
    } catch (error) {
      if (sourceProblem(error).key === 'web.flags.disabled') onOff()
      throw error
    }
  }, ({ key }) => key)
  usePeriodicRefresh(() => { if (isShown && !rows.reading) rows.again() }, REREAD_MS)
  const changes = useChanges(null, isShown)
  // the list stays while one source is open. What somebody did there is in it when they come back, and not after the next look
  const wasShown = useRef(isShown)
  useEffect(() => {
    if (isShown && !wasShown.current) { rows.again(); changes.again() }
    wasShown.current = isShown
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it comes back
  }, [isShown])
  const { items } = rows
  const manages = about?.manages ?? false
  const isRefused = rows.error !== null && sourceProblem(rows.error).notAllowed === true
  const isNothing = items?.length === 0 && query === '' && !rows.isOther
  // whoever searches keeps the field, also when one is left
  const isSearched = query !== '' || text !== '' || (about?.total ?? 0) >= SEARCH_FROM
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {manages && isShown && <InHead><PrimaryButton className="min-h-9 gap-2" aria-haspopup="dialog" onClick={() => setConnecting(true)} data-connect-source=""><Plus aria-hidden="true" className="size-4" />{t('companyMap.sources.connect')}</PrimaryButton></InHead>}
      <h2 tabIndex={-1} className="sr-only" data-sources-heading="">{t('companyMap.tabs.sources')}</h2>
      {isRefused && <MayNotAsk />}
      {rows.error !== null && !isRefused && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} describe={sourceProblem} />}
      {!items && rows.error === null && <LoadingRows label={t('companyMap.sources.loading')} />}
      {items && (
        <div className="flex min-w-0 flex-col gap-4 xl:flex-row xl:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <section aria-labelledby={`${id}-list`} className="@container flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-3 sm:p-4">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <h3 id={`${id}-list`} className="text-label-lg font-semibold">{t('companyMap.sources.title')}</h3>
                {isSearched && <ListSearch label={t('companyMap.sources.search')} value={text} onChange={setText} />}
              </div>
              <p role="status" className="sr-only">{query === '' || rows.isOther || !about ? '' : t('companyMap.sources.foundCount', { count: about.total, number: formatNumber(about.total) })}</p>
              {items.length === 0
                ? <ListEmpty icon={Waypoints} title={t(isNothing ? 'companyMap.sources.none.title' : 'companyMap.sources.noneFound')}>
                    {isNothing && (
                      <span className="flex flex-col items-center gap-3">
                        {t(manages ? 'companyMap.sources.none.manage' : 'companyMap.sources.none.ask')}
                        {manages && <SecondaryButton aria-haspopup="dialog" onClick={() => setConnecting(true)} data-connect-first="">{t('companyMap.sources.connect')}</SecondaryButton>}
                      </span>
                    )}
                  </ListEmpty>
                : <Table items={items} labelledBy={`${id}-list`} isOther={rows.isOther} manages={manages} changed={badgeOf(changes.value?.items ?? [])} />}
              {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} describe={sourceProblem} />}
              {rows.isMore && (
                <div className="flex flex-wrap items-center gap-3">
                  <SecondaryButton disabled={rows.reading} onClick={rows.more} data-more-sources="">{t('web.data.more')}</SecondaryButton>
                  {about && <span className="text-label-sm text-secondary">{t('companyMap.sources.shown', { shown: formatNumber(items.length), count: about.total, number: formatNumber(about.total) })}</span>}
                </div>
              )}
              <p className="text-label-sm text-secondary">{t('companyMap.sources.rowsStay')}</p>
            </section>
            <Changes read={changes} onChanged={rows.again} />
            <PaperChanges isShown={isShown} onChanged={rows.again} />
            <NotesCard orgId={orgId} slug={slug} />
          </div>
          {manages && (
            <div className="flex min-w-0 flex-col gap-4 empty:hidden xl:w-[22rem] xl:shrink-0">
              <FoundCard waiting={about!.waiting} isShown={isShown} onChanged={rows.again} />
              <AppsPanel />
            </div>
          )}
        </div>
      )}
      {isConnecting && <ConnectChoice onClose={() => setConnecting(false)} />}
    </div>
  )
}

function Table({ items, labelledBy, isOther, manages, changed }: { items: readonly CompanySource[]; labelledBy: string; isOther: boolean; manages: boolean; changed: ReadonlyMap<string, number> }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const hasRuntimes = useSetFlag('studio.enabled', orgId)
  return (
    <table className={`w-full min-w-0 text-label @max-[44rem]:block ${isOther ? 'opacity-60' : ''}`} aria-labelledby={labelledBy} aria-busy={isOther || undefined} data-source-table={items.length}>
      <thead className="@max-[44rem]:sr-only">
        <tr>{(['source', 'system', 'who', 'read', 'entries', 'state'] as const).map((name) => <th key={name} scope="col" className={HEAD}>{t(`companyMap.sources.column.${name}`)}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-border border-t border-border @max-[44rem]:block">
        {items.map((source) => <Row key={source.key} source={source} isRuntimeSaid={manages && hasRuntimes} manages={manages} changes={changed.get(source.key) ?? 0} />)}
      </tbody>
    </table>
  )
}

function Row({ source, isRuntimeSaid, manages, changes }: { source: CompanySource; isRuntimeSaid: boolean; manages: boolean; changes: number }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const { key, name, about, readAt, entries, state, ways } = source
  return (
    <tr className="@max-[44rem]:block @max-[44rem]:py-3" data-source={key} data-source-state={state}>
      <th scope="row" className={`${CELL} text-start font-normal @max-[44rem]:block @max-[44rem]:pb-1 @min-[44rem]:w-[24%]`}>
        <ShellLink href={sourcesPath(slug, key)} className={`${LINK} !text-label !font-semibold !text-foreground wrap-anywhere hover:underline pointer-coarse:inline-block pointer-coarse:py-2.5`} data-open-source="" {...nameProps(name)} />
        {about && <span className="line-clamp-2 text-label-sm text-secondary wrap-anywhere" dir="auto">{about}</span>}
      </th>
      <td className={`${CELL} wrap-break-word @max-[44rem]:inline`} data-source-system="">{systemWords(source, t)}</td>
      <td className={`${NEXT} wrap-anywhere`} data-source-who="">{reachedBy(source, t)}</td>
      <td className={`${NEXT} text-secondary @min-[44rem]:whitespace-nowrap`} data-source-read={readAt ?? ''}>
        {readAt === null
          ? t('companyMap.sources.neverRead')
          : <time dateTime={readAt} title={formatDateTime(readAt)}><span className="@max-[44rem]:hidden">{formatRelative(readAt)}</span><span className="@min-[44rem]:hidden">{t('companyMap.sources.readAt', { when: formatRelative(readAt) })}</span></time>}
      </td>
      <td className={`${NEXT} text-secondary @min-[44rem]:whitespace-nowrap`} data-source-entries={entries ?? ''}>
        {(entries ?? 0) === 0
          ? <><span className="@max-[44rem]:hidden">{t('companyMap.sources.noEntries')}</span><span className="@min-[44rem]:hidden">{t('companyMap.sources.notInMap')}</span></>
          : <Entries source={source} />}
      </td>
      <td className={`${CELL} @max-[44rem]:mt-1.5 @max-[44rem]:block`}>
        <span className="flex min-w-0 flex-wrap gap-1.5">
          <Pill said={stateOf(source)} name="source" />
          <ChangesPill count={changes} />
          {manages && !isInCowork(source) && <Pill said={{ key: 'companyMap.sources.notInCowork', tone: 'quiet' }} />}
          {isRuntimeSaid && !isInRuntime(source) && <Pill said={{ key: 'companyMap.sources.notInRuntime', tone: 'quiet' }} />}
        </span>
        {/* which of its ways does not work */}
        {state === 'partly' && ways.filter((way) => way.state !== 'ready').map((way) => (
          <span key={way.id} className="mt-1 block text-label-sm text-secondary wrap-anywhere" data-way-down={way.kind}>{t('companyMap.sources.wayIs', { place: placeOfWay(way, t), state: t(stateOfWay(way.state).key) })}</span>
        ))}
        {ways.flatMap(({ id, state: its, share }) => (share && (its === 'ready' || share.away) ? [[id, loadWords(share, t)] as const] : [])).map(([id, words]) => words && <span key={id} className="mt-1 block text-label-sm text-secondary wrap-anywhere" data-source-load="">{words}</span>)}
      </td>
    </tr>
  )
}
