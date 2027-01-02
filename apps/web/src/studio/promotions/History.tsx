/** What went from one branch of the project to another one (BLD-9): the newest first, with who asked for it, when, which version it made, and whether it was brought back. */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioPromotion, StudioPromotionList, StudioPromotionsQuery } from '@nexgile/platform-client'
import { useDrawnEachMinute } from '../../shell/use-now'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { TextField } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import { useChoiceInAddress, useFindInAddress } from '../find-in-address'
import { useFirstNew } from '../first-new'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE } from '../layout'
import { useKept } from '../tests/use-kept'
import { whoWords } from '../who'
import { SELECT } from './Bring'
import type { Params } from './use-look'
import { BADGE, bringPath, endedAtHost, standingOf, STANDINGS } from './words'

const PAGE = 50
/** After a person stops typing for this long, the service is asked. */
const PAUSE_MS = 250
/** From so many on there is a field that finds one. */
const MANY = 8
type State = NonNullable<StudioPromotionsQuery['state']> | ''
const STATES: ReadonlyArray<readonly [State, string]> = [['', 'studio.promotions.history.all'], ['waits', 'studio.promotions.history.waits'], ['done', 'studio.promotions.history.done'], ['undone', 'studio.promotions.history.undone']]

const ENDS = {
  back: 'studio.promotions.history.back', came: 'studio.promotions.history.came', mergedAt: 'studio.promotions.history.mergedAt',
  ended: 'studio.promotions.history.ended', closedAt: 'studio.promotions.history.closedAt',
} as const

function Entry({ promotion: p, orgSlug, projectId, host, isOpen }: { promotion: StudioPromotion; orgSlug: string; projectId: string; host: string; isOpen: boolean }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const standing = standingOf(p)
  const { label, look } = STANDINGS[standing]
  const nobody = t('studio.releases.somebody')
  const end = p.undone ?? p.ended
  const isAtHost = !p.undone && endedAtHost(p)
  const how = p.undone ? 'back' : p.state === 'done' ? (isAtHost ? 'mergedAt' : 'came') : isAtHost ? 'closedAt' : 'ended'
  return (
    <li className={`grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 border-t border-border py-2.5 text-label-sm first:border-t-0 @2xl:grid-cols-[minmax(0,1.4fr)_9.5rem_minmax(0,1.2fr)_5.5rem] ${isOpen ? '-mx-2 rounded-md bg-fill-selected px-2' : ''}`} data-promotion={p.id} data-state={standing}>
      <span className="min-w-0 @max-2xl:col-start-1">
        <ShellLink href={bringPath(orgSlug, projectId, { bring: p.id })} aria-current={isOpen ? 'true' : undefined} className={`${LINK} wrap-anywhere`}><bdi>{t('studio.promotions.history.from', { source: p.source.name, target: p.target.name })}</bdi></ShellLink>
        {p.message && <span dir="auto" className="line-clamp-2 text-secondary wrap-anywhere">{written(p.message)}</span>}
      </span>
      <span className="@max-2xl:col-start-2 @max-2xl:row-start-1"><span className={`${BADGE} ${look}`}>{t(label)}</span></span>
      <span dir="auto" className="min-w-0 text-secondary wrap-anywhere @max-2xl:col-span-2" title={formatDateTime((end ?? p.asked).at)} data-more-inside="">
        {t('studio.promotions.history.asked', { name: whoWords(t, p.asked.by, nobody), when: formatRelative(p.asked.at) })}
        {end && ` ${t(ENDS[how], { host, name: whoWords(t, end.by, nobody), when: formatRelative(end.at) })}`}
      </span>
      <span className="text-secondary @max-2xl:col-span-2">{p.target.version !== null && t('studio.changes.version', { version: p.target.version })}</span>
    </li>
  )
}

export function History({ client, params, orgSlug, host, open, news }: { client: StudioClient; params: Params; orgSlug: string; /** The name of the Git host. */ host: string; /** The one that is open beside the list. */ open: string | null; /** Another text when something was done. */ news: string }) {
  const { t } = useTranslation()
  const [typed, setTyped] = useFindInAddress('history')
  const [search, setSearch] = useState(typed)
  const [state, setState] = useChoiceInAddress<State>('standing', STATES.map(([one]) => one), '')
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [typed])
  const ask = useCallback((signal: AbortSignal | null, before?: string) => client.call('studio.promotions.list', { params, query: { limit: PAGE, ...(search && { search }), ...(state && { state }), ...(before !== undefined && { before }) } }, signal ? { signal } : {}), [client, params, search, state, news]) // eslint-disable-line react-hooks/exhaustive-deps
  const { value: page, error, again, reading } = useKept(useCallback((signal: AbortSignal) => ask(signal), [ask]))
  // what a press brought belongs to the first page behind which it stands
  const [older, setOlder] = useState<{ after: StudioPromotionList; items: StudioPromotion[]; next: string | null } | null>(null)
  const mine = older?.after === page ? older : null
  const next = mine ? mine.next : (page?.next ?? null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<unknown>(null)
  const [list, goOn] = useFirstNew<HTMLUListElement>()
  const showMore = async () => {
    if (busy || !page || next === null) return
    setBusy(true)
    setFailed(null)
    try {
      const part = await ask(null, next)
      setOlder({ after: page, items: [...(mine?.items ?? []), ...part.promotions], next: part.next })
    } catch (caught) {
      setFailed(caught)
    }
    setBusy(false)
  }
  const id = useId()
  const isFiltered = search !== '' || state !== ''
  const [hadMany, setHadMany] = useState(false)
  useEffect(() => { if (page && page.total > MANY) setHadMany(true) }, [page])
  const items = [...(page?.promotions ?? []), ...(mine?.items ?? [])]
  return (
    <section className={`${CARD} @container`} aria-label={t('studio.promotions.history.title')} data-history={page?.total ?? ''} data-ready={page && !reading ? '' : undefined}>
      <h2 className={SECTION_TITLE}>{t('studio.promotions.history.title')}</h2>
      {(hadMany || isFiltered) && (
        <div role="search" className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
          <TextField id={`${id}-find`} type="search" label={t('studio.promotions.history.find')} value={typed} maxLength={200} autoComplete="off" onChange={(event) => setTyped(event.target.value)} data-find-promotion="" />
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-state`} className="text-label-sm font-medium">{t('studio.promotions.history.state')}</label>
            <select id={`${id}-state`} value={state} onChange={(event) => setState(event.target.value as State)} className={`${SELECT} h-9`} data-promotion-state="">{STATES.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select>
          </div>
        </div>
      )}
      <SaidHere>{isFiltered && page && <p className="text-label-sm text-secondary" data-found={page.total}>{t('studio.promotions.history.found', { count: page.total, number: formatNumber(page.total) })}</p>}</SaidHere>
      {error !== null && <Problem error={error} onRetry={again} reading={reading} />}
      {!page && error === null && <LoadingRows label={t('studio.promotions.history.reading')} />}
      {page && page.total === 0 && !isFiltered && <p className="text-label" data-history-empty="">{t('studio.promotions.history.empty')}</p>}
      {items.length > 0 && <ul ref={list} role="list" className="min-w-0">{items.map((promotion) => <Entry key={promotion.id} promotion={promotion} orgSlug={orgSlug} projectId={params.projectId} host={host} isOpen={promotion.id === open} />)}</ul>}
      {failed !== null && <Problem error={failed} onRetry={() => void showMore()} reading={busy} />}
      {next !== null && page && <button type="button" aria-disabled={busy} onClick={goOn(() => void showMore())} className={`${LINK} min-h-8 w-fit aria-disabled:opacity-60`} data-more-promotions="">{t('studio.branches.moreOf', { number: formatNumber(Math.min(PAGE, page.total - items.length)) })}</button>}
    </section>
  )
}
