/**
 * `/hosted-runtimes` (RDY-8, docs/agents/hosted-runtime-operators.md): for the people of Nexgile whom the settings of the installation name. The operators see which hosted Runtimes there are, with state and
 * numbers, write what a break was, and announce work. The support sees the keys that customers gave them, and looks inside with one. `?runtime=` is one Runtime, `?door=` a key. For everybody else there is no such
 * page.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import { type AllHostedForOperators, type HostedForOperators, STUDIO_HOSTED_WATCH as W, type StudioHostedBreak, type StudioHostedWindow } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { browserTimeZone, formatDate, formatDateTime, formatDateTimeRange, formatList, formatNumber, zoneName } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { TextArea, useLine } from '../../../settings/components/form-fields'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { statusOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import NotFoundPage from '../../../shell/NotFoundPage'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { MoreButton, Problem, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { FIELD } from '../../release/parts'
import { Refused, useHostedForm } from '../real/form'
import { SIZES, STATES } from '../real/words'
import { TAG } from '../TrialCard'
import { STILL } from '../trial-words'
import { InsidePage } from './InsidePage'
import { minutesOf, NOWS, percentOf, seesOf, spanOf, WHATS, watchProblem, whyOf } from './words'
import { useMoreAgain } from '../../kept-place'

export const operatorsPath = (place: { runtime?: string; door?: string; find?: string } = {}): string => {
  const query = new URLSearchParams(Object.entries(place).filter(([, value]) => value)).toString()
  return `/hosted-runtimes${query && `?${query}`}`
}
const isId = (text: string | null): text is string => text !== null && /^[0-9a-f-]{36}$/i.test(text)

export default function OperatorsPage({ client = platform }: { client?: StudioClient }) {
  const query = new URLSearchParams(useShellSearch())
  const [runtime, door] = [query.get('runtime'), query.get('door')]
  if (isId(runtime)) return <OneRuntime key={runtime} client={client} hostedId={runtime} />
  return isId(door) ? <InsidePage key={door} client={client} doorId={door} back={operatorsPath()} /> : <Everything client={client} find={query.get('find') ?? ''} />
}

const isNobody = (error: unknown): boolean => error !== null && statusOf(error) === 404

function Head({ title, about, back, children }: { title: string; about?: string; back?: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  return (
    <header className="flex min-w-0 flex-col items-start gap-3">
      {back && <ShellLink href={operatorsPath()} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.hosted.operators.title')}</ShellLink>}
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 max-w-5xl flex-1 basis-80 flex-col gap-1"><h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{title}</h1>{about && <p className={PAGE_DESCRIPTION}>{about}</p>}</div>
        {children}
      </div>
    </header>
  )
}

type AllPage = { items: readonly HostedForOperators[]; nextCursor: string | null; all: AllHostedForOperators }

function Everything({ client, find }: { client: StudioClient; find: string }) {
  const { t } = useTranslation()
  useShellTitle('studio.hosted.operators.title')
  const doorsRead = useCallback((signal: AbortSignal) => client.call('me.hosted.doors', {}, { signal }), [client])
  const doors = useRead(doorsRead)
  const [list, store] = usePagedList<HostedForOperators, AllPage>(`hosted-operators:${find}`, async (after) => {
    const all = await client.call('me.hosted.list', { query: { find, ...(after && { after }) } })
    return { items: all.runtimes, nextCursor: all.next, all }
  }, { keyOf: (one) => one.id })
  useMoreAgain('hosted', list.status === 'ready' ? list.items.length : null, list.hasMore && !list.loadingMore && list.error === null ? () => void store.loadMore() : null)
  const [noOperator, noSupport] = [isNobody(list.error), isNobody(doors.error)]
  if (noOperator && noSupport) return <NotFoundPage />
  const isReady = (noOperator || list.status !== 'loading') && !doors.reading
  return (
    <div className={`${STUDIO_PAGE} mx-auto max-w-7xl`} data-hosted-operators="" data-ready={isReady ? '' : undefined}>
      <Head title={t('studio.hosted.operators.title')} about={t('studio.hosted.operators.about')} />
      {!noSupport && (
        <section aria-labelledby="hosted-my-keys" className={`${CARD} text-label`} data-hosted-my-keys={doors.value?.doors.length}>
          <h2 id="hosted-my-keys" className={SECTION_TITLE}>{t('studio.hosted.operators.keys')}</h2>
          {doors.error !== null && <Problem error={doors.error} onRetry={doors.again} reading={doors.reading} />}
          {doors.reading && <LoadingRows label={t('studio.hosted.operators.loading')} />}
          {doors.value?.doors.length === 0 && <p>{t('studio.hosted.operators.noKeys')}</p>}
          {doors.value && doors.value.doors.length > 0 && (
            <ul role="list" className="flex min-w-0 flex-col">
              {doors.value.doors.map((door) => (
                <li key={door.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-my-key={door.id} data-door-state={door.state}>
                  <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                    <h3 dir="auto" className="font-semibold wrap-anywhere">{door.organization}</h3>
                    <p dir="auto" className="wrap-anywhere">{door.reason}</p>
                    <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{seesOf(t, door)} {door.state === 'open' && door.until ? t('studio.hosted.operators.until', { time: formatDateTime(door.until) }) : t('studio.hosted.operators.waits')}</p>
                  </div>
                  <ShellLink href={operatorsPath({ door: door.id })} className="inline-flex min-h-10 items-center rounded-md border border-border bg-background px-4 text-label font-medium hover:bg-fill-hover">{t('studio.hosted.operators.look')}<span className="sr-only">: {door.organization}</span></ShellLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {!noOperator && <AllRuntimes client={client} find={find} list={list} store={store} />}
    </div>
  )
}

function AllRuntimes({ client, find, list: { items, status, error, hasMore, loadingMore, page }, store }: { client: StudioClient; find: string; list: ReturnType<typeof usePagedList<HostedForOperators, AllPage>>[0]; store: ReturnType<typeof usePagedList<HostedForOperators, AllPage>>[1] }) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(find, (next) => navigateShell(operatorsPath({ find: next }), { replace: true }))
  const [isOpen, setOpen] = useState(false)
  const [said, setSaid] = useState<number | null>(null)
  const all = page?.all
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-all={status === 'ready' ? items.length : undefined}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 id={id} className={SECTION_TITLE}>{t('studio.hosted.operators.all')}</h2>
        {all && <SecondaryButton onClick={() => { setSaid(null); setOpen(true) }} className="min-h-10" data-hosted-action="announce">{t('studio.hosted.operators.announce')}</SecondaryButton>}
      </div>
      <SaidHere isResult>{said !== null && <p data-hosted-announced={said}>{t('studio.hosted.operators.announced', { count: said, formatted: formatNumber(said) })}</p>}</SaidHere>
      {all && (
        <p className="text-label-sm text-secondary wrap-anywhere" data-hosted-places={all.places.length}>
          {all.places.length === 0 ? t('studio.hosted.operators.noPlaces') : t('studio.hosted.operators.places', { places: formatList(all.places.map(({ name, lastAt }) => (lastAt ? t('studio.hosted.operators.place', { name, time: formatDateTime(lastAt) }) : t('studio.hosted.operators.placeSilent', { name })))) })}
        </p>
      )}
      <div role="search" className="relative w-full max-w-sm">
        <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
        <LookFor dir="auto" maxLength={100} value={words} onLook={setWords} aria-label={t('studio.hosted.operators.find')} placeholder={t('studio.hosted.operators.find')} className={`${FIELD} h-10 w-full ps-9`} data-hosted-find-runtime="" />
      </div>
      {status === 'loading' && <LoadingRows label={t('studio.hosted.operators.loading')} />}
      <SaidHere>{status === 'ready' && items.length === 0 && <p>{t(find ? 'studio.hosted.operators.foundNone' : 'studio.hosted.operators.none')}</p>}</SaidHere>
      {items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col">
          {items.map((one) => (
            <li key={one.id} className="relative flex min-w-0 flex-col gap-1 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-one={one.id}>
              <h3 className="font-semibold wrap-anywhere"><ShellLink href={operatorsPath({ runtime: one.id })} dir="auto" className="text-accent hover:text-foreground">{one.organization}</ShellLink></h3>
              <Facts one={one} />
            </li>
          ))}
        </ul>
      )}
      {error !== null && <Problem error={error} onRetry={() => void (items.length > 0 ? store.loadMore() : store.load())} />}
      {hasMore && error === null && <MoreButton reading={loadingMore} onMore={() => void store.loadMore()} className="self-start" data-hosted-more="runtimes">{t('studio.hosted.watch.more')}</MoreButton>}
      {isOpen && all && <AnnounceDialog client={client} regions={all.regions} onDone={(announced) => { setSaid(announced); void store.refresh() }} onClose={() => setOpen(false)} />}
    </section>
  )
}

function Facts({ one }: { one: HostedForOperators }) {
  const { t } = useTranslation()
  const { state, since, now, region, size, version, uptime, down, toWrite } = one
  return (
    <>
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
        <span className={`${TAG} ${STATES[state].look}`} data-hosted-state={state}>{t(STATES[state].word)}</span>
        {now !== 'off' && now !== 'stopped' && <span className={`${TAG} ${NOWS[now].look}`} data-hosted-now={now}>{t(NOWS[now].word)}</span>}
        {toWrite > 0 && <span className={`${TAG} ${STILL}`} data-hosted-to-write={toWrite}>{t('studio.hosted.operators.toWrite', { count: toWrite, formatted: formatNumber(toWrite) })}</span>}
      </p>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
        {t('studio.hosted.operators.facts', { region, size: t(SIZES[size].name), version: version ?? '–', date: formatDate(since) })} {uptime === null ? t('studio.hosted.operators.notMeasured') : t('studio.hosted.operators.month', { uptime: percentOf(uptime), minutes: minutesOf(down) })}
      </p>
    </>
  )
}

// ── one Runtime ──────────────────────────────────────────────────────────────

function OneRuntime({ client, hostedId }: { client: StudioClient; hostedId: string }) {
  const { t } = useTranslation()
  useShellTitle('studio.hosted.operators.title')
  const read = useCallback((signal: AbortSignal) => client.call('me.hosted.get', { params: { hostedId }, query: {} }, { signal }), [client, hostedId])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  const [older, setOlder] = useState<{ after: unknown; breaks: readonly StudioHostedBreak[]; next: string | null; reading: boolean; error: unknown } | null>(null)
  const more = older?.after === value ? older : null
  const [open, setOpen] = useState<{ what: 'explain'; one: StudioHostedBreak } | { what: 'withdraw'; one: StudioHostedWindow } | { what: 'announce' } | null>(null)
  if (isNobody(error)) return <NotFoundPage />
  const close = () => setOpen(null)
  const next = more ? more.next : value?.next ?? null
  const breaks = value ? [...value.breaks, ...(more?.breaks ?? [])] : []
  const onMore = async () => {
    if (next === null || more?.reading) return
    const before = { after: value, breaks: more?.breaks ?? [], next, error: null }
    setOlder({ ...before, reading: true })
    const part = await client.call('me.hosted.get', { params: { hostedId }, query: { after: next } }).catch((caught: unknown) => ({ caught }))
    setOlder((now) => (now?.after !== value ? now : 'caught' in part ? { ...before, reading: false, error: part.caught } : { after: value, breaks: [...before.breaks, ...part.breaks], next: part.next, reading: false, error: null }))
  }
  return (
    <div className={`${STUDIO_PAGE} mx-auto max-w-5xl`} data-hosted-operator-one={hostedId} data-ready={value ? '' : undefined}>
      <Head back title={value?.runtime.organization ?? t('studio.hosted.operators.one')}>
        {value && <SecondaryButton onClick={() => setOpen({ what: 'announce' })} className="min-h-10" data-hosted-action="announce">{t('studio.hosted.operators.announce')}</SecondaryButton>}
      </Head>
      {error !== null && <Problem error={error} onRetry={answer.again} reading={answer.reading} />}
      {!value && error === null && <LoadingRows label={t('studio.hosted.operators.loading')} />}
      {value && (
        <>
          <section aria-label={t('studio.hosted.operators.state')} className={`${CARD} text-label`}><Facts one={value.runtime} /></section>
          <section aria-labelledby="hosted-windows" className={`${CARD} text-label`} data-hosted-windows={value.windows.length}>
            <h2 id="hosted-windows" className={SECTION_TITLE}>{t('studio.hosted.watch.planned')}</h2>
            {value.windows.length === 0 && <p>{t('studio.hosted.operators.noWindows')}</p>}
            {value.windows.length > 0 && (
              <ul role="list" className="flex min-w-0 flex-col gap-2">
                {value.windows.map((one) => (
                  <li key={one.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2" data-hosted-window={one.id}>
                    <span dir="auto" className="min-w-0 wrap-anywhere">{t('studio.hosted.watch.plannedLine', { time: formatDateTimeRange(one.from, one.until), note: one.note })}</span>
                    <SecondaryButton onClick={() => setOpen({ what: 'withdraw', one })} className="min-h-9 !px-3 !text-label-sm max-sm:min-h-10" data-hosted-action="withdraw">{t('studio.hosted.operators.withdraw')}<span className="sr-only">: {formatDateTime(one.from)}</span></SecondaryButton>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section aria-labelledby="hosted-op-breaks" className={`${CARD} text-label`}>
            <h2 id="hosted-op-breaks" className={SECTION_TITLE}>{t('studio.hosted.watch.breaks')}</h2>
            {breaks.length === 0 && <p>{t('studio.hosted.watch.none')}</p>}
            {breaks.length > 0 && (
              <ol role="list" className="flex min-w-0 flex-col">
                {breaks.map((one) => (
                  <li key={one.id} className="flex min-w-0 flex-col items-start gap-1 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-break={one.id}>
                    <h3 className="font-semibold wrap-anywhere">{spanOf(t, one)}</h3>
                    <p className="text-label-sm text-secondary wrap-anywhere">{one.minutes === 0 && one.until ? t('studio.hosted.break.wasNone') : t('studio.hosted.break.seen', { minutes: minutesOf(one.minutes), what: t(WHATS[one.what]), places: formatList(one.places) })}</p>
                    <p dir="auto" className="whitespace-pre-line wrap-anywhere">{whyOf(t, one)}</p>
                    {one.done && <p dir="auto" className="whitespace-pre-line wrap-anywhere"><strong className="font-semibold">{t('studio.hosted.break.done')}</strong> {one.done}</p>}
                    <SecondaryButton onClick={() => setOpen({ what: 'explain', one })} className="min-h-9 !px-3 !text-label-sm max-sm:min-h-10" data-hosted-action="explain">{t(one.writtenAt ? 'studio.hosted.operators.rewrite' : 'studio.hosted.operators.write')}<span className="sr-only">: {formatDateTime(one.from)}</span></SecondaryButton>
                  </li>
                ))}
              </ol>
            )}
            {more?.error != null && <Problem error={more.error} onRetry={() => void onMore()} />}
            {next !== null && more?.error == null && <MoreButton reading={more?.reading === true} onMore={() => void onMore()} className="self-start" data-hosted-more="breaks">{t('studio.hosted.watch.more')}</MoreButton>}
          </section>
        </>
      )}
      {open?.what === 'explain' && <ExplainDialog client={client} hostedId={hostedId} one={open.one} onDone={answer.again} onClose={close} />}
      {open?.what === 'announce' && <AnnounceDialog client={client} hostedId={hostedId} regions={[]} onDone={answer.again} onClose={close} />}
      {open?.what === 'withdraw' && (
        <ConfirmDialog
          name="hosted-withdraw" title={t('studio.hosted.operators.withdrawTitle')} description={<p>{t('studio.hosted.operators.withdrawText', { time: formatDateTimeRange(open.one.from, open.one.until) })}</p>} confirmLabel={t('studio.hosted.operators.withdraw')} busyLabel={t('studio.runtimes.busy')}
          describe={watchProblem} onClose={close}
          onConfirm={async () => {
            await client.call('me.hosted.withdraw', { params: { hostedId, windowId: open.one.id }, body: {} })
            answer.again()
            close()
          }}
        />
      )}
    </div>
  )
}

type ExplainField = 'why' | 'done'
const EXPLAIN_PATHS: Readonly<Record<string, ExplainField>> = { why: 'why', done: 'done' }
export function checkExplained({ why, done }: Readonly<Record<ExplainField, string>>): FieldProblems<ExplainField> {
  return { ...(why.trim() === '' && { why: { key: 'studio.hosted.operators.missing' } }), ...(done.trim() === '' && { done: { key: 'studio.hosted.operators.missing' } }) }
}
function ExplainDialog({ client, hostedId, one, onDone, onClose }: { client: StudioClient; hostedId: string; one: StudioHostedBreak; onDone(): void; onClose(): void }) {
  const { t } = useTranslation()
  const { parts, busy, error, under, submit, forget } = useHostedForm<ExplainField>({
    place: `hosted.explain.${one.id}`, was: { why: one.why ?? '', done: one.done ?? '' }, check: checkExplained, of: EXPLAIN_PATHS, words: watchProblem,
    async send({ why, done }) {
      await client.call('me.hosted.explain', { params: { hostedId, breakId: one.id }, body: { was: one.writtenAt, why: why.trim(), done: done.trim() } })
      onDone()
      onClose()
    },
  })
  const close = () => { forget(); onClose() }
  return (
    <SettingsDialog
      name="hosted-explain" title={t('studio.hosted.operators.explainTitle')} wide="lg" busy={busy} onClose={close} onSubmit={submit} description={<p>{t('studio.hosted.operators.explainText', { time: spanOf(t, one) })}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('common.save')}</PrimaryButton></>}
    >
      <TextArea {...parts} field="why" label={t('studio.hosted.operators.why')} hint={t('studio.hosted.operators.whyHint', { count: W.cause })} rows={3} mono={false} />
      <TextArea {...parts} field="done" label={t('studio.hosted.operators.done')} hint={t('studio.hosted.operators.doneHint', { count: W.done })} rows={4} mono={false} />
      <Refused error={error} under={under} words={watchProblem} />
    </SettingsDialog>
  )
}

// ── announced work ───────────────────────────────────────────────────────────

type AnnounceField = 'region' | 'from' | 'until' | 'note'
const ANNOUNCE_PATHS: Readonly<Record<string, AnnounceField>> = { region: 'region', from: 'from', until: 'until', note: 'note' }
/** What a field of the browser holds is a time of the person's zone. */
const timeOf = (typed: string): number => (typed === '' ? NaN : new Date(typed).getTime())
export function checkAnnounced({ from, until, note }: Readonly<Record<AnnounceField, string>>, now: number): FieldProblems<AnnounceField> {
  const [begins, ends] = [timeOf(from), timeOf(until)]
  return {
    ...(!(begins >= now + W.ahead * 3_600_000) && { from: { key: 'studio.hosted.operators.fromWrong', values: { count: W.ahead } } }),
    ...(!(ends > begins && ends - begins <= 24 * 3_600_000) && { until: { key: 'studio.hosted.operators.untilWrong' } }),
    ...(note.trim() === '' && { note: { key: 'studio.hosted.operators.missing' } }),
  }
}
function AnnounceDialog({ client, hostedId = null, regions, onDone, onClose }: { client: StudioClient; hostedId?: string | null; regions: AllHostedForOperators['regions']; onDone(announced: number): void; onClose(): void }) {
  const { t } = useTranslation()
  const [zone] = useState(browserTimeZone)
  const { id, fields, parts, busy, error, under, submit, forget } = useHostedForm<AnnounceField>({
    place: `hosted.announce.${hostedId ?? 'region'}`, was: { region: regions[0]?.code ?? '', from: '', until: '', note: '' }, check: (typed) => checkAnnounced(typed, serverNow()), of: ANNOUNCE_PATHS, words: watchProblem,
    async send({ region, from, until, note }) {
      const { announced } = await client.call('me.hosted.announce', { body: { region: hostedId ? null : region, hostedId, from: new Date(timeOf(from)).toISOString(), until: new Date(timeOf(until)).toISOString(), note: note.trim() } })
      onDone(announced)
      onClose()
    },
  })
  const line = useLine(parts)
  const close = () => { forget(); onClose() }
  useEffect(() => { if (!hostedId && regions.length > 0 && !regions.some(({ code }) => code === fields.region)) parts.onChange({ region: regions[0]!.code }) })
  return (
    <SettingsDialog
      name="hosted-announce" title={t('studio.hosted.operators.announceTitle')} wide="lg" busy={busy} onClose={close} onSubmit={submit} description={<p>{t('studio.hosted.operators.announceText', { count: W.ahead })}</p>}
      actions={<><SecondaryButton onClick={close} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{busy ? t('studio.runtimes.busy') : t('studio.hosted.operators.announceButton')}</PrimaryButton></>}
    >
      {!hostedId && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-region`} className="text-label-sm font-medium">{t('studio.hosted.operators.region')}</label>
          <select id={`${id}-region`} value={fields.region} disabled={busy} onChange={(event) => parts.onChange({ region: event.target.value })} className={`${FIELD} h-10 w-fit max-w-full`}>{regions.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}</select>
        </div>
      )}
      {line('from', t('studio.hosted.operators.from'), { type: 'datetime-local', ...(zone && { hint: t('studio.hosted.operators.inZone', { zone: zoneName(zone) }) }) })}
      {line('until', t('studio.hosted.operators.untilField'), { type: 'datetime-local' })}
      {line('note', t('studio.hosted.operators.note'), { hint: t('studio.hosted.operators.noteHint'), maxLength: W.note })}
      <Refused error={error} under={under} words={watchProblem} />
    </SettingsDialog>
  )
}
