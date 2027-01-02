/**
 * The state of the Runtime that Nexgile runs for an organisation, `/o/:orgSlug/studio/runtimes/hosted/state` (RDY-8, docs/agents/hosted-runtime.md#uptime): how it is now, its last 90 days, every break with its
 * times, its cause and what was done, the months with their raw measurements, what it takes beside its limits, who hears of a break, and everybody of Nexgile who ever had a key. Everybody who sees Studio may read
 * it. It is no public page.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, Search } from 'lucide-react'
import type { StudioHostedBreak, StudioHostedDoor, StudioHostedLook, StudioHostedWatch } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { browserTimeZone, formatDateTime, formatDateTimeRange, formatList, formatMonth, formatNumber, zoneName } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { statusOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore, useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellHash, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { LINK, MoreButton, Problem, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { studioHostedPath, studioHostedStatePath } from '../../paths'
import { FIELD } from '../../release/parts'
import { studioProblem } from '../../studio-errors'
import { TAG } from '../TrialCard'
import { GOOD, STILL } from '../trial-words'
import { Days } from './Days'
import { LimitsCard } from './LimitsCard'
import { ToldCard } from './ToldCard'
import { asShown, DOOR_ENDS, minutesOf, NOWS, percentOf, seesOf, spanOf, uptimeOfDays, WHATS, whyOf } from './words'
import { useMoreAgain } from '../../kept-place'

const FLAG = 'studio.gaps.hst'
export const UPTIME_GUIDE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/hosted-runtime.md#uptime'
const LOOK_MS = { still: 30_000, away: 10_000 }

function Section({ name, title, about, children }: { name: string; title: string; about?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section id={name} aria-labelledby={id} tabIndex={-1} className={`${CARD} scroll-mt-4 text-label outline-none`} data-hosted-part={name}>
      <div className="flex min-w-0 flex-col gap-0.5"><h2 id={id} className={SECTION_TITLE}>{title}</h2>{about && <p className="text-label-sm text-secondary">{about}</p>}</div>
      {children}
    </section>
  )
}

/** Goes to what the address names behind `#`, once it is there. */
function useNamedPlace(isThere: boolean) {
  const hash = useShellHash()
  const went = useRef('')
  useEffect(() => {
    if (!isThere || hash.length < 2 || went.current === hash) return
    const place = document.getElementById(hash.slice(1))
    if (!place) return
    went.current = hash
    place.focus({ preventScroll: true })
    place.scrollIntoView({ block: 'start' })
  })
}

function Now({ watch }: { watch: StudioHostedWatch }) {
  const { t } = useTranslation()
  const { now, since, measuredAt, places, planned } = watch
  const zone = browserTimeZone()
  return (
    <Section name="now" title={t('studio.hosted.watch.now')} about={places.length > 0 ? t('studio.hosted.watch.places', { count: places.length, places: formatList(places) }) : undefined}>
      <SaidHere>
        <p className="flex min-w-0 flex-wrap items-center gap-2" data-hosted-now={now}>
          <span className={`${TAG} ${NOWS[now].look}`}>{t(NOWS[now].word)}</span>
          <span>{now === 'down' && since ? t('studio.hosted.uptime.away', { time: formatDateTime(since) }) : now === 'off' ? t('studio.hosted.uptime.off') : measuredAt ? t('studio.hosted.watch.measured', { time: formatDateTime(measuredAt) }) : t('studio.hosted.watch.notMeasured')}</span>
        </p>
      </SaidHere>
      {planned.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-label-sm font-semibold">{t('studio.hosted.watch.planned')}</h3>
          <ul role="list" className="flex min-w-0 flex-col gap-1">{planned.map((one) => <li key={one.id} dir="auto" className="wrap-anywhere" data-hosted-window={one.id}>{t('studio.hosted.watch.plannedLine', { time: formatDateTimeRange(one.from, one.until), note: one.note })}</li>)}</ul>
        </div>
      )}
      <p className="text-label-sm text-secondary">{zone ? t('studio.hosted.watch.zones', { zone: zoneName(zone) }) : t('studio.hosted.watch.zonesPlain')}</p>
    </Section>
  )
}

function LastDays({ watch: { days, promise } }: { watch: StudioHostedWatch }) {
  const { t } = useTranslation()
  const uptime = uptimeOfDays(days)
  return (
    <Section name="days" title={t('studio.hosted.watch.days', { count: days.length })}>
      <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <strong className="text-title font-semibold tabular-nums" data-hosted-days-uptime={uptime ?? 'none'}>{uptime === null ? t('studio.hosted.uptime.none') : percentOf(uptime)}</strong>
        {promise !== null && <span className="text-label-sm text-secondary">{t('studio.hosted.watch.promise', { promise: percentOf(promise) })}</span>}
      </p>
      <Days days={days} legend />
    </Section>
  )
}

function Break({ one }: { one: StudioHostedBreak }) {
  const { t } = useTranslation()
  const { id, until, minutes, what, places, done, writtenAt } = one
  return (
    <li id={`break-${id}`} tabIndex={-1} className="flex min-w-0 scroll-mt-4 flex-col gap-1 border-b border-border py-3 outline-none first:pt-0 last:border-b-0 last:pb-0 focus-visible:ring-2 focus-visible:ring-accent" data-hosted-break={id} data-minutes={minutes}>
      <h3 className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
        <span className="wrap-anywhere">{spanOf(t, one)}</span>
        {!until && <span className={`${TAG} ${NOWS.down.look}`}>{t('studio.hosted.break.open')}</span>}
      </h3>
      <p className="text-label-sm text-secondary wrap-anywhere">{minutes === 0 && until ? t('studio.hosted.break.wasNone') : t('studio.hosted.break.seen', { minutes: minutesOf(minutes), what: t(WHATS[what]), places: formatList(places) })}</p>
      <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-hosted-why="">{whyOf(t, one)}</p>
      {done ? <p dir="auto" className="whitespace-pre-line wrap-anywhere" data-hosted-done=""><strong className="font-semibold">{t('studio.hosted.break.done')}</strong> {done}</p> : until && minutes > 0 && <p className="text-label-sm text-secondary">{t('studio.hosted.break.notWritten')}</p>}
      {writtenAt && <p className="text-label-sm text-secondary">{t('studio.hosted.break.written', { time: formatDateTime(writtenAt) })}</p>}
    </li>
  )
}

function Breaks({ client, orgId, orgSlug, now }: { client: StudioClient; orgId: string; orgSlug: string; /** Changes when there may be another one. */ now: string }) {
  const { t } = useTranslation()
  const id = useId()
  const asked = new URLSearchParams(useShellSearch()).get('find') ?? ''
  const [words, setWords] = useTypedSearch(asked, (find) => navigateShell(`${studioHostedStatePath(orgSlug)}${find ? `?${new URLSearchParams({ find })}` : ''}`, { replace: true }))
  const [{ items, status, error, hasMore, loadingMore, page }, list] = usePagedList<StudioHostedBreak, { items: readonly StudioHostedBreak[]; nextCursor: string | null; total: number }>(`hosted-breaks:${orgId}:${asked}`, async (after) => {
    const { breaks, next, total } = await client.call('studio.hosted.breaks', { params: { orgId }, query: { find: asked, ...asShown(), ...(after && { after }) } })
    return { items: breaks, nextCursor: next, total }
  }, { keyOf: (one) => one.id })
  useMoreAgain('breaks', status === 'ready' ? items.length : null, hasMore && !loadingMore && error === null ? () => void list.loadMore() : null)
  const seen = useRef(now)
  useEffect(() => {
    if (seen.current === now) return
    seen.current = now
    void list.refresh()
  }, [now, list])
  useNamedPlace(status === 'ready')
  const total = page?.total ?? 0
  const isSearched = asked !== ''
  return (
    <Section name="breaks" title={t('studio.hosted.watch.breaks')}>
      {(isSearched || total > 0 || words !== '') && (
        <div role="search" className="relative w-full max-w-sm">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <LookFor id={id} dir="auto" maxLength={100} value={words} onLook={setWords} aria-label={t('studio.hosted.watch.find')} placeholder={t('studio.hosted.watch.find')} className={`${FIELD} h-10 w-full ps-9`} data-hosted-find-break="" />
        </div>
      )}
      <SaidHere>{status === 'ready' && total > 0 && <p className="text-label-sm text-secondary" data-hosted-found={total}>{t(isSearched ? 'studio.hosted.watch.found' : 'studio.hosted.watch.count', { count: total, formatted: formatNumber(total) })}</p>}</SaidHere>
      {status === 'loading' && <LoadingRows label={t('studio.hosted.watch.loading')} />}
      {status === 'ready' && total === 0 && <p data-hosted-no-breaks="">{t(isSearched ? 'studio.hosted.watch.foundNone' : 'studio.hosted.watch.none')}</p>}
      {items.length > 0 && <ol role="list" className="flex min-w-0 flex-col">{items.map((one) => <Break key={one.id} one={one} />)}</ol>}
      {error !== null && <Problem error={error} onRetry={() => void (items.length > 0 ? list.loadMore() : list.load())} />}
      {hasMore && error === null && <MoreButton reading={loadingMore} onMore={() => void list.loadMore()} className="self-start" data-hosted-more="breaks">{t('studio.hosted.watch.more')}</MoreButton>}
    </Section>
  )
}

function Months({ watch: { months, promise }, orgId }: { watch: StudioHostedWatch; orgId: string }) {
  const { t } = useTranslation()
  return (
    <Section name="months" title={t('studio.hosted.watch.months')} about={<>{t('studio.hosted.watch.monthsAbout')} <a href={UPTIME_GUIDE_URL} target="_blank" rel="noopener" className={LINK}>{t('studio.hosted.watch.rule')}<span className="sr-only"> {t('studio.trial.newTab')}</span></a></>}>
      {months.length === 0 ? <p>{t('studio.hosted.uptime.off')}</p> : (
        <ol role="list" className="flex min-w-0 flex-col">
          {months.map(({ month, uptime, down, planned, asked, stopped, breaks, isWhole }) => {
            const name = formatMonth(month)
            const apart = [...(planned > 0 ? [t('studio.hosted.apart.planned', { minutes: minutesOf(planned) })] : []), ...(asked > 0 ? [t('studio.hosted.apart.asked', { minutes: minutesOf(asked) })] : []), ...(stopped > 0 ? [t('studio.hosted.apart.stopped', { minutes: minutesOf(stopped) })] : [])]
            const isKept = uptime !== null && promise !== null && uptime >= promise
            return (
              <li key={month} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-month={month} data-uptime={uptime ?? 'none'}>
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                  <h3 className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
                    <span>{name}</span><span className="tabular-nums">{uptime === null ? t('studio.hosted.uptime.none') : percentOf(uptime)}</span>
                    {!isWhole ? <span className={`${TAG} ${STILL}`}>{t('studio.hosted.watch.part')}</span> : uptime !== null && promise !== null && <span className={`${TAG} ${isKept ? GOOD : NOWS.down.look}`}>{t(isKept ? 'studio.hosted.watch.kept' : 'studio.hosted.watch.missed')}</span>}
                  </h3>
                  <p className="text-label-sm text-secondary wrap-anywhere">{breaks === 0 ? t('studio.hosted.watch.noBreaks') : t('studio.hosted.watch.breaksOf', { count: breaks, formatted: formatNumber(breaks), minutes: minutesOf(down) })}{apart.length > 0 && ` ${t('studio.hosted.apart.line', { what: formatList(apart) })}`}</p>
                </div>
                <a href={`/api/v1/orgs/${encodeURIComponent(orgId)}/studio/hosted/state/months/${month}`} download={`measurements-${month}.csv`} className={`${SECONDARY_BUTTON_CLASS} min-h-9 gap-2 !px-3 !text-label-sm max-sm:min-h-10`} data-hosted-measurements={month}>
                  <Download aria-hidden="true" className="size-4" />{t('studio.hosted.watch.download')}<span className="sr-only">: {name}</span>
                </a>
              </li>
            )
          })}
        </ol>
      )}
    </Section>
  )
}

function Door({ door, names }: { door: StudioHostedDoor; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation()
  const { id, person, reason, state, askedBy, askedAt, openedAt, until, endedAt, endedWhy, looks, lookedAt, hours } = door
  const when = state === 'asked' ? t('studio.hosted.help.waits', { count: hours }) : openedAt ? t('studio.hosted.keys.open', { time: formatDateTimeRange(openedAt, endedAt ?? until ?? openedAt) }) : t('studio.hosted.keys.neverOpen')
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-key={id} data-door-state={state} data-looks={looks}>
      <h3 dir="auto" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-semibold wrap-anywhere">{person.name}{state === 'open' && <span className={`${TAG} ${GOOD}`}>{t('studio.hosted.keys.now')}</span>}</h3>
      <p dir="auto" className="wrap-anywhere">{reason}</p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{seesOf(t, door, names)}</p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{when} {endedWhy && t(DOOR_ENDS[endedWhy])} {t('studio.hosted.keys.asked', { name: askedBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(askedAt) })}</p>
      <p className="text-label-sm">{looks === 0 || !lookedAt ? t('studio.hosted.keys.noLooks') : t('studio.hosted.keys.looks', { count: looks, formatted: formatNumber(looks), time: formatDateTime(lookedAt) })}</p>
    </li>
  )
}

function Keys({ client, orgId, watch }: { client: StudioClient; orgId: string; watch: StudioHostedWatch }) {
  const { t } = useTranslation()
  const [{ items, status, error, hasMore, loadingMore }, list] = usePagedList<StudioHostedDoor>(`hosted-doors:${orgId}`, async (after) => {
    const { doors, next } = await client.call('studio.hosted.doors', { params: { orgId }, query: { ...(after && { after }) } })
    return { items: doors, nextCursor: next }
  }, { keyOf: (one) => one.id })
  useMoreAgain('doors', status === 'ready' ? items.length : null, hasMore && !loadingMore && error === null ? () => void list.loadMore() : null)
  const now = JSON.stringify(watch.doors.map(({ id, state, looks }) => [id, state, looks]))
  const seen = useRef(now)
  useEffect(() => {
    if (seen.current === now) return
    seen.current = now
    void list.refresh()
  }, [now, list])
  const names = new Map(watch.areas.map(({ id, name }) => [id, name]))
  return (
    <Section name="keys" title={t('studio.hosted.keys.title')} about={t('studio.hosted.keys.about')}>
      {status === 'loading' && <LoadingRows label={t('studio.hosted.watch.loading')} />}
      {status === 'ready' && items.length === 0 && <p data-hosted-no-keys="">{t('studio.hosted.keys.none')}</p>}
      {items.length > 0 && <ol role="list" className="flex min-w-0 flex-col">{items.map((door) => <Door key={door.id} door={door} names={names} />)}</ol>}
      {error !== null && <Problem error={error} onRetry={() => void (items.length > 0 ? list.loadMore() : list.load())} />}
      {hasMore && error === null && <MoreButton reading={loadingMore} onMore={() => void list.loadMore()} className="self-start" data-hosted-more="keys">{t('studio.hosted.watch.more')}</MoreButton>}
    </Section>
  )
}

export interface StateViewProps {
  watch: StudioHostedWatch | null
  look: StudioHostedLook | null
  error: unknown
  client: StudioClient
  orgId: string
  orgSlug: string
  onRetry(): void
  onWatch(watch: StudioHostedWatch): void
}

export function StateView({ watch, look, error, client, orgId, orgSlug, onRetry, onWatch }: StateViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.hosted.watch.title')
  const isNone = error !== null && statusOf(error) === 404
  const isThere = look?.hosted != null && look.hosted.state !== 'ended' && look.hosted.state !== 'ending'
  return (
    <div className={STUDIO_PAGE} data-studio-hosted-state={watch?.now ?? (isNone ? 'none' : undefined)} data-ready={watch || isNone ? '' : undefined}>
      <header className="flex min-w-0 max-w-5xl flex-col items-start gap-3">
        <ShellLink href={studioHostedPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.hosted.title')}</ShellLink>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.hosted.watch.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.hosted.watch.intro')}</p>
        </div>
      </header>
      {isNone ? <Notice tone="info">{t('studio.hosted.watch.noRuntime')}</Notice> : error !== null && <Problem error={error} onRetry={onRetry} />}
      {!watch && error === null && <LoadingRows label={t('studio.hosted.watch.loading')} />}
      {watch && (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-4">
            <Now watch={watch} />
            <LastDays watch={watch} />
            <Breaks client={client} orgId={orgId} orgSlug={orgSlug} now={`${watch.lastBreak?.id} ${watch.lastBreak?.until} ${watch.lastBreak?.minutes} ${watch.lastBreak?.writtenAt}`} />
            <Months watch={watch} orgId={orgId} />
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <LimitsCard watch={watch} size={isThere ? look.hosted!.size : null} />
            <ToldCard client={client} orgId={orgId} watch={watch} mayChange={look?.may.manage === true && isThere} onWatch={onWatch} />
            <Keys client={client} orgId={orgId} watch={watch} />
          </div>
        </div>
      )}
    </div>
  )
}

function HostedState({ client }: { client: StudioClient }) {
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback(async (signal: AbortSignal) => {
    const [look, watch] = await Promise.all([client.call('studio.hosted.get', { params: { orgId } }, { signal }), client.call('studio.hosted.state', { params: { orgId } }, { signal })])
    return { look, watch }
  }, [client, orgId])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  // what an action answered is newer than what was read before it
  const [said, setSaid] = useState<{ over: unknown; watch: StudioHostedWatch } | null>(null)
  usePeriodicRefresh(() => {
    if (!answer.reading) answer.again()
  }, value?.watch.now === 'down' ? LOOK_MS.away : LOOK_MS.still)
  const switchedOff = error !== null && studioProblem(error).switchedOff === true
  useEffect(() => {
    if (switchedOff) void flagsStore.load(orgId)
  }, [switchedOff, orgId])
  if (switchedOff) return <FeatureDisabledPage flag={FLAG} />
  return (
    <StateView
      watch={said && said.over === value ? said.watch : value?.watch ?? null} look={value?.look ?? null} error={error} client={client} orgId={orgId} orgSlug={slug} onRetry={answer.again}
      onWatch={(watch) => {
        setSaid({ over: value, watch })
        answer.again()
      }}
    />
  )
}

export default function StatePage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const state = useFlagOffByDefault(FLAG, orgId)
  if (state === 'wait') return <LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.watch.loading')} />
  if (state !== 'on') return <FeatureDisabledPage flag={FLAG} />
  return <HostedState key={orgId} client={client} />
}
