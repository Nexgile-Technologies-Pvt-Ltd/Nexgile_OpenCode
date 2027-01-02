/**
 * An answer that somebody kept as a page (WIS-5, docs/cloud/data-questions.md). It asks its database when it is opened, with the rights of whoever opens it, or shows the
 * numbers of then with their date. In a creation the same page stands without its settings.
 *
 * One over the company map (USE-3) asks several sources, and says once to each person what changed in the map since it was made.
 */
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CalendarClock, RotateCw, TriangleAlert } from 'lucide-react'
import type { DataAnswerCard as Card, DataPage, DataSchedule, DataScheduleRun } from '@nexgile/platform-client'
import { mapChangesInWords, markIn } from '@nexgile/shared/databases/answer-words'
import { ANSWER_BUTTON, ANSWER_BUTTON_STRONG, type AnswerMark, DataAnswerCard, DataAnswerEntryContext, type DataAnswerEntryProps, DataAnswerWorkedOutContext } from '@nexgile/ui/data-answer'
import { i18n } from '@nexgile/shared/i18n'
import { withCoworkStrings, withMapStrings } from '../../app-strings'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { usePageSearch } from '@nexgile/ui/page-search'
import { activeLanguage, formatDate, formatDateTime, formatNumber } from '../../format'
import { chatPath } from '../../home/waiting-words'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { PAGE_TITLE } from '../../pages/page-headings'
import { nameProps, shortName } from '../../shell/display'
import { codeOf } from '../../shell/errors'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { wayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, LINK } from '../looks'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { FromTheMap } from './from-the-map'
import { databasesOf, type KeptPlace, placeWords, runWords, scheduleState, whenWords, wordingOf, zoneWords } from './kept'
import { keptPagesPath } from './kept-path'
import { Ask, Refusal, WhyNot } from './kept-parts'
import { NotRead, Pill } from './parts'
import { ScheduleDialog } from './ScheduleDialog'
import { ThisIsWrong } from './this-is-wrong'
import { MapHasNumber, UseNumberDialog } from './UseNumberDialog'
import { dataProblem } from './words'

/** The version of the company map that an answer rests on (CMP-7). It is loaded with the texts of the map, and only for an answer that rests on it. */
const OfVersion = lazyPart(withMapStrings(i18n, () => import('../../company-map/versions/WorkedOutWith')), { isQuiet: true })
const WorkedOutWith = (props: ComponentProps<typeof OfVersion>) => (props.version ? <Suspense fallback={null}><OfVersion {...props} /></Suspense> : null)

const WorkedOutBelow = lazy(withCoworkStrings(i18n, () => import('./WorkedOut')))

const REREAD_MS = 30_000
const ASKING_MS = 2_500

/**
 * The page itself, and what its database says now. `isSeen`: whether it may ask by itself, since what nobody looks at costs nobody anything. `isHeld`: somebody writes in
 * a dialog over it, so it is not read again by itself: a page that is gone meanwhile would take away what they wrote.
 */
function useKept(place: KeptPlace, pageId: string, isSeen: boolean, { isHeld = false, onOff }: { isHeld?: boolean; onOff?(error: unknown): void } = {}) {
  const { client, orgId } = place
  const read = useAnswer(pageId, async (signal) => {
    try {
      return (await client.call('data.page', { params: { orgId, pageId } }, { signal })).page
    } catch (error) {
      onOff?.(error)
      throw error
    }
  })
  const { value: page, put } = read
  const asking = useStep()
  const [answer, setAnswer] = useState<{ card: Card | null; no: Parameters<typeof WhyNot>[0]['no'] | null } | null>(null)
  const ask = (keep = false) => asking.run(async () => {
    const { page: now, card, no } = await client.call('data.openPage', { params: { orgId, pageId }, body: { keep } })
    put(now)
    // what was there stays beside the reason why there is nothing new
    setAnswer((last) => ({ card: card ?? last?.card ?? null, no }))
  })
  const isOpened = useRef(false)
  const latest = useRef(ask)
  latest.current = ask
  const asksByItself = isSeen && page !== null && (page.opensWith === 'again' || page.kept === null)
  useEffect(() => {
    if (!asksByItself || isOpened.current) return
    isOpened.current = true
    latest.current()
  }, [asksByItself])
  const isWaiting = page?.mySchedules.some(({ runs }) => runs[0]?.state === 'waiting' && runs[0].reason === null) ?? false
  usePeriodicRefresh(() => { if (!read.reading && !asking.busy && !isHeld) read.again() }, isWaiting ? ASKING_MS : REREAD_MS)
  /** The page has another question: what its database said is not its answer any more. */
  const isAnother = (saved: DataPage) => { put(saved); setAnswer(null) }
  return { read, page, answer, ask, asking, isAnother }
}

/** The card with the numbers of now, or with those of then while the database is asked, or because it says nothing. */
function Answer({ place, kept: { read, page, answer, ask, asking }, onUseNumber, children }: { place: KeptPlace; kept: ReturnType<typeof useKept>; onUseNumber?(): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const [isWorkedOut, setWorkedOut] = useState(false)
  const { client, orgId, slug } = place
  const workedOut = useMemo(() => ({ show: () => setWorkedOut((was) => !was), isShown: () => isWorkedOut }), [isWorkedOut])
  const Entry = useMemo(() => function EntryOfMap(props: DataAnswerEntryProps) { return <Suspense fallback={null}><FromTheMap show="entry" place={{ client, orgId, slug }} {...props} /></Suspense> }, [client, orgId, slug])
  if (!page) return null
  const isOfMap = page.connection === null
  const card = answer?.card ?? page.kept
  const isOld = answer?.card === null || answer === null
  // what it rests on can have been stopped since, and then nobody has to ask to hear it
  const no = answer === null ? page.stopped : answer.no
  const { busy, error } = asking
  // the plan of a question is for whoever asked it, and the kept numbers can be those of somebody else
  const plan = isOld ? undefined : card?.across?.id
  const hasNumber = onUseNumber && page.mapNumbers && <MapHasNumber numbers={page.mapNumbers} onUse={onUseNumber} />
  const again = <button type="button" className={ANSWER_BUTTON_STRONG} disabled={busy} onClick={() => ask()} data-ask-again=""><RotateCw aria-hidden="true" className={busy ? 'motion-safe:animate-spin' : ''} />{t(busy ? 'web.data.answer.asking' : 'web.data.answer.again')}</button>
  return (
    <div className="flex min-w-0 flex-col gap-3" aria-busy={busy || undefined} data-page-answer={card === null ? 'none' : isOld ? 'kept' : 'now'}>
      <div role="status" className="text-label-sm text-secondary empty:hidden" data-page-said="">{busy ? t(card === null ? 'web.data.page.asking' : 'web.data.page.askingOver', wordingOf(isOfMap)) : null}</div>
      {!busy && no && <Notice><WhyNot no={no} /></Notice>}
      {!busy && error !== null && <Refusal error={error} />}
      {card !== null
        ? (
          <div className={busy ? 'opacity-60' : ''}>
            <DataAnswerWorkedOutContext.Provider value={plan === undefined ? null : workedOut}><DataAnswerEntryContext.Provider value={isOfMap ? Entry : null}><DataAnswerCard
              card={card} hasTitle isStatementClosed={isOfMap} marks={marksOf(page, card, t)} beside={isOfMap ? <MapChanged place={place} page={page} card={card} put={read.put} /> : hasNumber}
              actions={<>{again}{children}<ThisIsWrong place={place} about={{ kind: 'page', id: page.id }} card={card} /></>}
              said={isOld && <span className="rounded-full bg-fill-selected px-2.5 py-0.5 text-caption font-medium text-secondary" data-kept-at="">{t('web.data.page.keptAt', { time: formatDateTime(page.keptAt) })}</span>}
            /></DataAnswerEntryContext.Provider></DataAnswerWorkedOutContext.Provider>
            {isWorkedOut && plan !== undefined && <div className="mt-3"><Suspense fallback={null}><WorkedOutBelow place={place} id={plan} /></Suspense></div>}
          </div>
        )
        : !busy && (answer !== null || error !== null) && <div className={`${CARD} flex flex-wrap gap-2 p-4`}>{hasNumber && <div className="min-w-0 basis-full">{hasNumber}</div>}{again}{children}</div>}
    </div>
  )
}

const DAY_MS = 86_400_000
/** So long a change of the map is said on a page to somebody who has not read it. Later its mark in the chart says it. */
const SAID_DAYS = 90
type Changes = NonNullable<DataPage['changes']>
const plainOf = (changes: Changes) => changes.map(({ version, ...change }) => ({ ...change, number: version.number, at: version.at }))
/** Whether the numbers of a card were worked out with this change. */
const isIn = (card: Card, { version }: Changes[number]): boolean => card.mapAt !== undefined && Date.parse(card.mapAt) >= Date.parse(version.at)

/** The days on which the numbers began to mean something else, in the chart. */
function marksOf({ changes = [] }: DataPage, card: Card, t: TFunction): AnswerMark[] {
  const labels = card.points?.labels ?? []
  return changes.flatMap(({ title, version: { at } }) => { const mark = markIn(labels, at); return mark ? [{ ...mark, text: t('web.data.mapChange.mark', { date: formatDate(at), title }) }] : [] })
}

/** What of the company map changed since the page was made: until this person says that they read it. */
function MapChanged({ place: { client, orgId }, page, card, put }: { place: KeptPlace; page: DataPage; card: Card; put(page: DataPage): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const isNew = (page.changes ?? []).filter(({ isRead, version }) => !isRead && Date.now() - Date.parse(version.at) < SAID_DAYS * DAY_MS)
  const last = isNew.map(({ version }) => version.at).toSorted().at(-1)
  if (last === undefined) return null
  const after = !isNew.every((change) => isIn(card, change)) ? 'before' : card.points || card.change ? 'anew' : 'differs'
  return (
    <div className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 rounded-md bg-info-tint px-3 py-2 text-label" data-map-changed={isNew.length}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-info" />
      <p dir="auto" className="min-w-0 flex-1 basis-56 text-info wrap-anywhere">{mapChangesInWords({ changes: plainOf(isNew), moreChanges: page.moreChanges, after }, (key, values) => String(t(key, values)), activeLanguage()).join(' ')}</p>
      <button type="button" className={ANSWER_BUTTON} disabled={busy} data-print-hide="" onClick={() => run(async () => { put((await client.call('data.readChanges', { params: { orgId, pageId: page.id }, body: { upTo: last } })).page) })} data-changes-read="">{t('web.data.mapChange.read')}</button>
      <Refusal error={error} />
    </div>
  )
}

/** In a creation. */
export default function KeptPageInText({ place, pageId, title }: { place: KeptPlace; pageId: string; title: string }) {
  const { t } = useTranslation()
  const [isSeen, setSeen] = useState(false)
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    const seen = new IntersectionObserver((entries) => { if (entries.some(({ isIntersecting }) => isIntersecting)) setSeen(true) })
    seen.observe(box.current!)
    return () => seen.disconnect()
  }, [])
  const isSearched = usePageSearch()
  const kept = useKept(place, pageId, isSeen || isSearched)
  const { read, page } = kept
  return (
    <section ref={box} aria-label={page?.title ?? title} className="flex min-w-0 flex-col gap-2 text-foreground" data-kept-in-text="">
      {!page && read.error === null && <div role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</div>}
      {read.error !== null && (dataProblem(read.error).gone || dataProblem(read.error).notAllowed ? <Notice tone="info">{t('web.data.page.gone')}</Notice> : <NotRead error={read.error} reading={read.reading} onRetry={read.again} />)}
      {page && (
        <>
          <Answer place={place} kept={kept} />
          <ShellLink href={keptPagesPath(place.slug, page.id)} className={`${LINK} self-start`} data-open-page="">{t('web.data.answer.open')}</ShellLink>
        </>
      )}
    </section>
  )
}

/** At its own address. */
export function OneKeptPage({ place, pageId, back, onOff }: { place: KeptPlace; pageId: string; back: ReactNode; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [dialog, setDialog] = useState<{ of: 'change' | 'delete' | 'number' } | { of: 'clock' | 'stop'; schedule: DataSchedule | null } | null>(null)
  const kept = useKept(place, pageId, true, { isHeld: dialog !== null, onOff })
  const { read, page } = kept
  const { client, orgId, slug } = place
  if (!page) {
    const isGone = read.error !== null && dataProblem(read.error).gone
    return (
      <>
        {back}
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t(isGone ? 'web.data.page.goneTitle' : 'web.titles.dataPages')}</h1>
        {isGone ? <p className="text-label text-secondary" data-page-gone="">{t('web.data.page.gone')}</p> : read.error !== null ? <NotRead error={read.error} reading={read.reading} onRetry={read.again} /> : <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
      </>
    )
  }
  const { title, createdBy, createdAt, may, workspaceId, sessionId, opensWith, mySchedules } = page
  const words = wordingOf(page.connection === null)
  const close = () => setDialog(null)
  // nothing was read under the dialog
  const leave = () => { close(); read.again() }
  const ofDialog = dialog && 'schedule' in dialog ? (mySchedules.find(({ id }) => id === dialog.schedule?.id) ?? dialog.schedule) : null
  return (
    <>
      <div className="contents" data-print-hide="">{back}</div>
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={`${PAGE_TITLE} wrap-anywhere`} {...nameProps(title, 120)} />
          <p className="text-label text-secondary wrap-anywhere" data-page-about="">
            {t(createdBy.name === null ? 'web.data.page.aboutNobody' : 'web.data.page.about', { database: databasesOf(page), name: createdBy.name ?? '', time: formatDateTime(createdAt), ...words })} {t(`web.data.page.opens.${opensWith}`, words)}
          </p>
          <WorkedOutWith slug={slug} version={page.mapVersion} asksTheMap={page.connection === null} />
          {workspaceId !== null && sessionId !== null && <ShellLink href={chatPath(slug, { workspaceId, runnerProjectId: null, sessionId })} className={`${LINK} self-start`} data-to-chat="" data-print-hide="">{t('web.data.page.chat')}</ShellLink>}
        </div>
        {may.change && (
          <div className="flex flex-wrap gap-2" data-print-hide="">
            <SecondaryButton aria-haspopup="dialog" onClick={() => setDialog({ of: 'change' })} data-change-page="">{t('web.data.change')}</SecondaryButton>
            <DangerButton aria-haspopup="dialog" onClick={() => setDialog({ of: 'delete' })} data-delete-page="">{t('web.data.page.delete')}</DangerButton>
          </div>
        )}
      </header>
      <Answer key={page.connection === null ? 'map' : 'own'} place={place} kept={kept} onUseNumber={() => setDialog({ of: 'number' })}>
        {mySchedules.length === 0 && <button type="button" className={ANSWER_BUTTON} aria-haspopup="dialog" onClick={() => setDialog({ of: 'clock', schedule: null })} data-each-monday=""><CalendarClock aria-hidden="true" />{t('web.data.answer.eachMonday')}</button>}
        {may.change && opensWith === 'kept' && <button type="button" className={ANSWER_BUTTON} disabled={kept.asking.busy} onClick={() => kept.ask(true)} data-keep-numbers="">{t('web.data.page.keepNow')}</button>}
      </Answer>
      {/* not for paper: when and where somebody gets the page is theirs alone */}
      {mySchedules.length > 0 && (
        <section aria-labelledby="data-clock" className={`${CARD} flex flex-col gap-3 p-4`} data-schedules="" data-print-hide="">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="data-clock" className="text-label-lg font-semibold">{t('web.data.clock.mine')}</h2>
            <SecondaryButton aria-haspopup="dialog" onClick={() => setDialog({ of: 'clock', schedule: null })} data-add-schedule="">{t('web.data.clock.add')}</SecondaryButton>
          </div>
          <ul className="flex min-w-0 flex-col divide-y divide-border">{mySchedules.map((schedule) => <Schedule key={schedule.id} place={place} page={page} schedule={schedule} put={read.put} onOld={read.again} onChange={() => setDialog({ of: 'clock', schedule })} onDelete={() => setDialog({ of: 'stop', schedule })} />)}</ul>
        </section>
      )}
      {dialog?.of === 'clock' && <ScheduleDialog place={place} before={ofDialog} isKept isOfMap={page.connection === null} keep={async () => page} onOld={read.again} onSaved={(saved) => { read.put(saved); close() }} onClose={leave} />}
      {dialog?.of === 'stop' && ofDialog && (
        <Ask
          name="data-schedule-delete" title={t('web.data.clock.delete.title')} about={t('web.data.clock.delete.about', { when: whenWords(ofDialog, t) })} button={t('web.data.clock.delete.button')} onClose={leave}
          act={async () => {
            try {
              read.put((await client.call('data.deleteSchedule', { params: { orgId, pageId, scheduleId: ofDialog.id } })).page)
            } catch (error) {
              // gone already, by this person's own press whose answer got lost or in another window: that is what was asked for
              if (codeOf(error) !== 'not_found') throw error
              read.again()
            }
            close()
          }}
        />
      )}
      {dialog?.of === 'number' && <UseNumberDialog place={place} page={page} onSaved={(saved) => { kept.isAnother(saved); close() }} onOld={read.again} onClose={leave} />}
      {dialog?.of === 'change' && <ChangePage place={place} page={page} onSaved={(saved) => { read.put(saved); close() }} onOld={read.again} onClose={leave} />}
      {dialog?.of === 'delete' && (
        <Ask
          name="data-page-delete" title={t('web.data.page.remove.title', { title: shortName(title) })} button={t('web.data.page.remove.button')} onClose={leave}
          about={[t('web.data.page.remove.about'), mySchedules.length + page.othersSchedules > 0 && t('web.data.page.remove.schedules', { count: mySchedules.length + page.othersSchedules, number: formatNumber(mySchedules.length + page.othersSchedules) })].filter(Boolean).join(' ')}
          act={async () => { const leadOn = wayFromHere(); await client.call('data.deletePage', { params: { orgId, pageId } }); leadOn(keptPagesPath(slug), { isGone: true }) }}
        />
      )}
    </>
  )
}

function Schedule({ place: { client, orgId, slug }, page, schedule, put, onOld, onChange, onDelete }: { place: KeptPlace; page: DataPage; schedule: DataSchedule; put(page: DataPage): void; onOld(): void; onChange(): void; onDelete(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const params = { orgId, pageId: page.id, scheduleId: schedule.id }
  const { nextAt, paused, runs, timeZone, whenAway } = schedule
  const zone = zoneWords(timeZone)
  const words = wordingOf(page.connection === null)
  const last = runs.find(({ awaySource }) => awaySource !== undefined) === runs[0] ? runs[0] : undefined
  const change = (isPaused: boolean) => run(async () => {
    try {
      put((await client.call('data.updateSchedule', { params, body: { expectedVersion: schedule.version, isPaused } })).page)
    } catch (refused) {
      if (dataProblem(refused).isOld) onOld()
      throw refused
    }
  })
  const said = (one: DataScheduleRun): string => { const { key, values } = runWords(one, t); return t(key, { ...values, ...words }) }
  const isAsking = runs[0]?.state === 'waiting' && runs[0].reason === null
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3 first:pt-0 last:pb-0" data-schedule={schedule.id}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <h3 id={`schedule-${schedule.id}`} className="text-label font-medium wrap-anywhere">{whenWords(schedule, t)}{zone !== null && <span className="font-normal text-secondary"> ({zone})</span>}</h3>
          <p className="text-label-sm text-secondary wrap-anywhere">{placeWords(schedule, t)}. {t(`web.data.clock.away.${whenAway}Short`, words)}</p>
          {nextAt !== null && <p className="text-label-sm text-secondary">{t('web.data.clock.next', { time: formatDateTime(nextAt) })}</p>}
          {paused !== null && paused !== 'person' && <p className="text-label-sm wrap-anywhere" data-stopped={paused}>{t(`web.data.clock.stopped.${paused}`, words)}</p>}
          {last && <p className="text-label-sm wrap-anywhere" data-last-time={last.state}>{t('web.data.clock.lastTime', { what: said(last) })}</p>}
        </div>
        <Pill said={scheduleState(schedule)} name="schedule" />
      </div>
      <div role="group" aria-labelledby={`schedule-${schedule.id}`} className="flex flex-wrap gap-2">
        {paused === null && <SecondaryButton disabled={busy || isAsking} onClick={() => run(async () => { put((await client.call('data.sendNow', { params })).page) })} data-send-now="">{t('web.data.clock.now')}</SecondaryButton>}
        {paused === 'no_place' ? null : <SecondaryButton disabled={busy} onClick={() => change(paused === null)} data-pause-schedule={String(paused === null)}>{t(paused === null ? 'web.data.one.pause' : 'web.data.one.goOn')}</SecondaryButton>}
        <SecondaryButton disabled={busy} aria-haspopup="dialog" onClick={onChange} data-change-schedule="">{t('web.data.change')}</SecondaryButton>
        <SecondaryButton disabled={busy} aria-haspopup="dialog" onClick={onDelete} data-delete-schedule="">{t('web.data.clock.delete.button')}</SecondaryButton>
      </div>
      <Refusal error={error} />
      {runs.length > 0 && (
        <details className="min-w-0" data-runs="">
          <summary className={`${LINK} cursor-pointer`}>{t('web.data.clock.runs', { count: runs.length, number: formatNumber(runs.length) })}</summary>
          <ul className="flex flex-col gap-1.5 pt-2">
            {runs.map((one) => {
              const { tone } = runWords(one, t)
              return (
                <li key={one.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-label-sm" data-run={one.state} data-tone={tone}>
                  <time dateTime={one.dueAt} className="text-secondary tabular-nums">{formatDateTime(one.dueAt)}</time><span className="min-w-0 wrap-anywhere">{said(one)}{one.message !== null && one.state === 'failed' && <span className="block text-secondary">{one.message}</span>}</span>
                  <WorkedOutWith slug={slug} version={one.mapVersion} isShort />
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </li>
  )
}

function ChangePage({ place: { client, orgId }, page, onSaved, onOld, onClose }: { place: KeptPlace; page: DataPage; onSaved(page: DataPage): void; onOld(): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const words = wordingOf(page.connection === null)
  const [title, setTitle] = useState(page.title)
  const [opensWith, setOpensWith] = useState(page.opensWith)
  const { busy, error, run } = useStep()
  const isWrong = title.trim() === ''
  const save = () => {
    if (isWrong) return
    run(async () => {
      try {
        onSaved((await client.call('data.updatePage', { params: { orgId, pageId: page.id }, body: { expectedVersion: page.version, title: title.trim(), opensWith } })).page)
      } catch (refused) {
        // what is typed stays, and a second press is about the page of now; one that is gone is read when the dialog is closed
        const { isOld, gone } = dataProblem(refused)
        if (isOld && !gone) onOld()
        throw refused
      }
    })
  }
  return (
    <SettingsDialog
      name="data-page" title={t('web.data.page.changeTitle')} busy={busy} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isWrong} data-save-page="">{t(busy ? 'web.data.clock.saving' : 'web.data.clock.save')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <TextField id={`${id}-title`} label={t('web.data.page.title')} value={title} maxLength={120} dir="auto" onChange={({ target }) => setTitle(target.value)} data-page-title="" />
        <fieldset className="m-0 flex min-w-0 flex-col gap-2.5 border-0 p-0">
          <legend className="mb-2 p-0 text-label font-semibold">{t('web.data.page.opensWith')}</legend>
          {(['again', 'kept'] as const).map((one) => (
            <label key={one} className="flex cursor-pointer items-start gap-2 text-label max-sm:min-h-11">
              <input type="radio" name={`${id}-opens`} value={one} checked={opensWith === one} onChange={() => setOpensWith(one)} className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" data-choice={one} />
              <span className="min-w-0">{t(`web.data.page.choice.${one}`, words)}<span className="block text-label-sm text-secondary">{t(`web.data.page.choice.${one}About`, words)}</span></span>
            </label>
          ))}
        </fieldset>
        <Refusal error={error} />
      </div>
    </SettingsDialog>
  )
}
