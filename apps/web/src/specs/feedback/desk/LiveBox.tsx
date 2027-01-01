/**
 * A theme that is live (FDB-3): since when and in which version, the message to the people who wrote, and what became of it. It
 * stands where the question "What should happen?" stands otherwise. The message is a draft until somebody presses Send: it goes
 * to each person once, however often they wrote, and never to somebody who did not say that the team may write back.
 *
 * - What a person typed stays while the page reads the theme again.
 * - Pressing twice sends it once. Somebody sent it meanwhile: the box shows what they sent and says so.
 * - A Viewer sees that it is live and how many people were told, not the message.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Rocket, RotateCcw } from 'lucide-react'
import { MarkThemeLiveBody, THEME_LIVE_LIMITS, type MarkThemeLiveInput, type ThemeCameBack, type ThemeDetail, type ThemeTell, type ThemeTold } from '@nexgile/platform-client'
import { plainDate } from '@nexgile/spec-model/urgent-fix'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { relativeTime } from '../../../cloud/agents/relative-time'
import { formatDateTime, formatNumber, formatRelative } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { ShellLink } from '../../components/parts'
import { SPECS_AREA, SPECS_CONTROL, SPECS_FIELD, SPECS_LINK } from '../../components/specs-styles'
import { feedbackConnectPath, feedbackItemPath } from '../../paths'
import { searchOfPlace } from '../connect/model'
import type { FeedbackProblem } from '../model'
import { FeedbackProblemNotice } from '../parts'
import { dayOf, deliveryWords, liveWords, messageProblems, peopleOf, sourceWords, toldWords, waysWords, type Message } from './live-model'
import type { Words } from './model'

/** What is on its way to the server. */
export type LiveBusy = 'send' | 'hold' | 'mark' | 'unmark' | null

export interface LiveBoxProps {
  orgSlug: string
  /** Who the email comes from, as the people outside know them; null: a person's own space, which has no such name. */
  from: string | null
  projectKey: string
  theme: ThemeDetail
  canTriage: boolean
  now: number
  busy: LiveBusy
  problem: FeedbackProblem | null
  onSend(message: Message): void
  /** The message waits for a person, and does not go out by itself. */
  onHold(): void
}

const BOX = 'flex min-w-0 flex-col gap-3 rounded-xl border-2 bg-raised p-4'

function Said({ words }: { words: Words }) {
  const { t } = useTranslation()
  return <>{t(words.key, words.values)}</>
}

/** People that are named at once; more of them are folded. */
const NAMED = 5

/** Who gets the message, so that nobody has to guess who "the 2 people" are: each with the report they wrote last. */
function People({ tell, orgSlug, projectKey, now }: { tell: ThemeTell } & Pick<LiveBoxProps, 'orgSlug' | 'projectKey' | 'now'>) {
  const { t } = useTranslation()
  const { people } = tell
  if (people.length === 0) return null
  const left = peopleOf(tell) - people.length
  const list = (
    <ul className="flex min-w-0 flex-col gap-1" aria-label={t('specs.feedback.desk.live.people')} data-desk-people={people.length}>
      {people.map((one) => (
        <li key={`${one.item.id} ${one.via}`} className="flex min-w-0 flex-wrap items-baseline gap-x-2" data-desk-person={one.via}>
          <span className="min-w-0 font-medium wrap-anywhere" dir="auto">{one.name ?? one.email ?? t('specs.feedback.desk.live.noName')}</span>
          <span className="min-w-0 text-secondary wrap-anywhere">{one.via === 'app' ? t('specs.feedback.desk.live.personInApp') : one.name && <bdi>{one.email}</bdi>}</span>
          <span className="text-secondary">{t('specs.feedback.desk.live.wrote', { day: dayOf(one.wroteAt, now) })} <ShellLink href={feedbackItemPath(orgSlug, projectKey, one.item.key)} className={`${SPECS_LINK} font-mono`}>{one.item.key}</ShellLink></span>
        </li>
      ))}
      {left > 0 && <li className="text-secondary">{t('specs.feedback.desk.live.peopleMore', { count: left, n: formatNumber(left) })}</li>}
    </ul>
  )
  if (people.length <= NAMED) return <div className="text-label-sm">{list}</div>
  return (
    <details className="min-w-0 text-label-sm">
      <summary className={`${SPECS_LINK} w-fit cursor-pointer`}>{t('specs.feedback.desk.live.showPeople')}</summary>
      <div className="mt-1.5">{list}</div>
    </details>
  )
}

/** What the email says below the words of the person, in the words that the email has: they sign for it with the button. */
function EmailAdds({ tell, from }: { tell: ThemeTell; from: string | null }) {
  const { t } = useTranslation()
  const first = tell.people.find((one) => one.via === 'email')
  if (!first) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3 text-label-sm text-secondary" data-desk-email-adds="">
      <p className="font-medium text-foreground">{t('specs.feedback.desk.live.adds')}</p>
      <p className="wrap-anywhere">{t('web.notifications.email.feedback.live.reason', { orgName: from ?? '', date: plainDate(first.wroteAt.slice(0, 10)) })}</p>
      <p className="wrap-anywhere">{t('specs.feedback.desk.live.addsLink', { link: t('web.notifications.email.feedback.live.stop') })}</p>
    </div>
  )
}

/** Subject and words of the message, as a draft that a person reads, changes and sends. */
function MessageForm({ tell, isFirst, from, orgSlug, projectKey, busy, now, onSend, onHold }: { tell: ThemeTell; isFirst: boolean } & Pick<LiveBoxProps, 'from' | 'orgSlug' | 'projectKey' | 'busy' | 'now' | 'onSend' | 'onHold'>) {
  const { t } = useTranslation()
  const id = useId()
  // null: as the server drafted it, also when that changes
  const [typed, setTyped] = useState<Message | null>(null)
  const [wasSent, setWasSent] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const message = typed ?? tell.draft
  const problems = wasSent ? messageProblems(message) : {}
  const people = peopleOf(tell)
  const send = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setWasSent(true)
    const found = messageProblems(message)
    const first = (['subject', 'words'] as const).find((field) => found[field])
    if (first) return form.current?.querySelector<HTMLElement>(`[data-desk-message="${first}"]`)?.focus()
    onSend({ subject: message.subject.trim(), words: message.words.trim() })
  }
  const described = (field: keyof Message) => [`${id}-hint`, problems[field] && `${id}-${field}-problem`].filter(Boolean).join(' ')
  const problemLine = (field: keyof Message) => problems[field] && <p id={`${id}-${field}-problem`} className="text-label-sm text-destructive"><Said words={problems[field]} /></p>
  return (
    <form ref={form} noValidate onSubmit={send} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-sunken p-3" aria-labelledby={`${id}-title`} data-desk-tell={people}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h4 id={`${id}-title`} className="text-label font-semibold">{t(isFirst ? 'specs.feedback.desk.live.tell' : 'specs.feedback.desk.live.tellMore', { count: people, n: formatNumber(people) })}</h4>
        <p id={`${id}-hint`} className="text-label-sm text-secondary wrap-anywhere">{from && tell.emails > 0 && `${t('specs.feedback.desk.live.from', { name: from })} `}{t('specs.feedback.desk.live.hint')}</p>
      </div>
      <People tell={tell} orgSlug={orgSlug} projectKey={projectKey} now={now} />
      {tell.goesOutAt && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-desk-goes-out="">
          <span>{t('specs.feedback.desk.live.goesOut', { when: formatRelative(Math.max(Date.parse(tell.goesOutAt), now), now) })}</span>
          <SecondaryButton type="button" className="min-h-9 text-label-sm pointer-coarse:min-h-11" disabled={busy !== null} aria-busy={busy === 'hold' || undefined} onClick={onHold} data-desk-hold="">{t('specs.feedback.desk.live.hold')}</SecondaryButton>
        </p>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-subject`} className="text-label-sm font-medium">{t('specs.feedback.desk.live.subject')}</label>
        <input id={`${id}-subject`} value={message.subject} maxLength={THEME_LIVE_LIMITS.subjectChars * 2} readOnly={busy === 'send'} onChange={(event) => setTyped({ ...message, subject: event.target.value })} aria-invalid={problems.subject ? true : undefined} aria-describedby={described('subject')} className={SPECS_FIELD} dir="auto" autoComplete="off" data-desk-message="subject" />
        {problemLine('subject')}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-words`} className="text-label-sm font-medium">{t('specs.feedback.desk.live.words')}</label>
        <textarea id={`${id}-words`} rows={6} value={message.words} maxLength={THEME_LIVE_LIMITS.wordsChars * 2} readOnly={busy === 'send'} onChange={(event) => setTyped({ ...message, words: event.target.value })} aria-invalid={problems.words ? true : undefined} aria-describedby={described('words')} className={SPECS_AREA} dir="auto" data-desk-message="words" />
        {problemLine('words')}
      </div>
      <EmailAdds tell={tell} from={from} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <PrimaryButton type="submit" className={`${SPECS_CONTROL} gap-2 text-label-sm`} aria-disabled={busy !== null || undefined} aria-busy={busy === 'send' || undefined} data-desk-send="">
          {busy === 'send' && <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />}
          {t('specs.feedback.desk.live.send', { count: people, n: formatNumber(people) })}
        </PrimaryButton>
        <p className="text-label-sm text-secondary" data-desk-ways="">{waysWords(tell, t)}{tell.more > 0 && <> {t('specs.feedback.desk.live.more', { count: tell.more, n: formatNumber(tell.more) })}</>}</p>
      </div>
    </form>
  )
}

/** Who was told, by whom, and what became of the emails. */
function Told({ told, now, tellAgain }: { told: ThemeTold; now: number; tellAgain: boolean }) {
  const { t, i18n } = useTranslation()
  const isNow = now - Date.parse(told.at) < 60_000
  const words = toldWords(told, isNow ? t('specs.feedback.desk.live.justNow') : (relativeTime(told.at, now, i18n.language) ?? formatDateTime(told.at)))
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg bg-sunken p-3 text-label-sm" data-desk-told={peopleOf(told)}>
      <p className="wrap-anywhere"><span className="font-semibold" dir="auto"><Said words={words} /></span> <span className="text-secondary">{waysWords(told, t)}</span></p>
      {deliveryWords(told).filter((line) => line.kind !== 'again' || tellAgain).map((line) => <p key={line.kind} className={line.kind === 'waiting' ? 'text-secondary' : ''} data-desk-delivery={line.kind}><Said words={line} /></p>)}
      {told.message && (
        <details className="min-w-0">
          <summary className={`${SPECS_LINK} w-fit cursor-pointer text-secondary`}>{t('specs.feedback.desk.live.showMessage')}</summary>
          <div className="mt-1 flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3" data-desk-sent="">
            <p className="font-medium wrap-anywhere" dir="auto">{told.message.subject}</p>
            <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{told.message.words}</p>
          </div>
        </details>
      )}
    </div>
  )
}

/** Reports that came through a ticket: a person answers there. */
function Tickets({ tickets, orgSlug, projectKey }: { tickets: ThemeTell['tickets']; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (tickets.length === 0) return null
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm" data-desk-tickets={tickets.length}>
      <p>{t('specs.feedback.desk.live.tickets', { count: tickets.length, n: formatNumber(tickets.length) })}</p>
      <ul className="flex min-w-0 flex-col gap-1">
        {tickets.map((ticket) => (
          <li key={ticket.item.id} className="flex min-w-0 items-baseline gap-2">
            <a href={ticket.url} target="_blank" rel="noopener noreferrer nofollow" className={`${SPECS_LINK} min-w-0 truncate`} dir="auto">{ticket.title ?? ticket.url}</a>
            <ShellLink href={feedbackItemPath(orgSlug, projectKey, ticket.item.key)} className="shrink-0 rounded-sm font-mono text-secondary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">{ticket.item.key}</ShellLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function LiveBox({ orgSlug, from, projectKey, theme, canTriage, now, busy, problem, onSend, onHold }: LiveBoxProps) {
  const { t } = useTranslation()
  const id = useId()
  const { now: live, told, tell } = theme.live
  const toldAt = told?.at ?? null
  const toldPlace = useRef<HTMLDivElement>(null)
  // the button that was pressed is gone, or belongs to other people now: the focus goes to what was sent
  const before = useRef(toldAt)
  useEffect(() => {
    if (before.current === toldAt) return
    before.current = toldAt
    if (toldAt && isFocusLost()) toldPlace.current?.focus({ preventScroll: true })
  }, [toldAt])
  if (!live) return null
  const people = peopleOf(tell)
  const isArchived = theme.status === 'archived'
  const isNobodyThere = tell !== null && told === null && people + tell.silent + tell.tickets.length === 0
  return (
    <section aria-labelledby={`${id}-title`} className={`${BOX} border-success/60`} data-desk-live={live.source}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 id={`${id}-title`} className="flex min-w-0 items-center gap-2 text-label-lg font-semibold">
          <Rocket aria-hidden="true" className="size-4 shrink-0 text-success" />
          <span className="min-w-0 wrap-anywhere" dir="auto"><Said words={liveWords(live, now)} /></span>
        </h3>
        <p className="text-label-sm text-secondary wrap-anywhere" dir="auto" data-desk-live-by=""><Said words={sourceWords(live)} /></p>
      </div>
      <div ref={toldPlace} tabIndex={-1} className="outline-none empty:hidden">
        {told ? <Told told={told} now={now} tellAgain={canTriage} /> : !canTriage && <p className="text-label-sm text-secondary" data-desk-not-told="">{t('specs.feedback.desk.live.notTold')}</p>}
      </div>
      <div aria-live="polite" className="empty:hidden"><FeedbackProblemNotice problem={problem} /></div>
      {tell && people > 0 && <MessageForm key={`${live.id} ${toldAt ?? ''}`} tell={tell} isFirst={told === null} from={from} orgSlug={orgSlug} projectKey={projectKey} busy={busy} now={now} onSend={onSend} onHold={onHold} />}
      {tell && <Tickets tickets={tell.tickets} orgSlug={orgSlug} projectKey={projectKey} />}
      {isNobodyThere && <p className="text-label-sm text-secondary" data-desk-nobody="">{t('specs.feedback.desk.live.nobody')}</p>}
      {tell && tell.silent > 0 && <p className="text-label-sm text-secondary" data-desk-silent={tell.silent}>{t('specs.feedback.desk.live.silent', { count: tell.silent, n: formatNumber(tell.silent) })}</p>}
      {canTriage && !tell && !isArchived && <p className="text-label-sm text-secondary" data-desk-tell-off="">{t('specs.feedback.desk.live.off')}</p>}
      {canTriage && told && !told.byItself && <p className="text-label-sm text-secondary">{t('specs.feedback.desk.live.offer')} <ShellLink href={feedbackConnectPath(orgSlug, projectKey, searchOfPlace({ sender: null, open: 'form' }))} className={`${SPECS_LINK} whitespace-nowrap`} data-desk-by-itself="">{t('specs.feedback.desk.live.offerLink')}</ShellLink></p>}
      {busy && <p role="status" className="sr-only">{t('specs.pieces.waiting')}</p>}
    </section>
  )
}

/** It was live and is reported again: the version of the fix beside the version of the new report. The question stands below it. */
export function CameBackBox({ back, orgSlug, projectKey, now }: { back: ThemeCameBack; orgSlug: string; projectKey: string; now: number }) {
  const { t } = useTranslation()
  const id = useId()
  const cell = 'flex min-w-0 flex-col gap-0.5 rounded-lg bg-sunken p-3'
  const version = (name: string | null) => <span className="text-label-lg font-semibold wrap-anywhere" dir="auto">{name ?? t('specs.feedback.desk.live.back.noVersion')}</span>
  return (
    <section aria-labelledby={`${id}-title`} className={`${BOX} border-info/60`} data-desk-back="">
      <h3 id={`${id}-title`} className="flex min-w-0 items-center gap-2 text-label-lg font-semibold"><RotateCcw aria-hidden="true" className="size-4 shrink-0 text-info" />{t('specs.feedback.desk.live.back.title')}</h3>
      <dl className="grid min-w-0 gap-2 text-label-sm" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(12rem, 100%), 1fr))' }}>
        <div className={cell} data-desk-back-fix="">
          <dt className="text-secondary">{t('specs.feedback.desk.live.back.fix')}</dt>
          <dd className="flex min-w-0 flex-col gap-0.5">{version(back.fixedIn)}<span className="text-secondary">{t('specs.feedback.desk.live.since', { day: dayOf(back.since, now) })}</span></dd>
        </div>
        <div className={cell} data-desk-back-report="">
          <dt className="text-secondary">{t('specs.feedback.desk.live.back.report')}</dt>
          <dd className="flex min-w-0 flex-col gap-0.5">
            {version(back.version)}
            <span className="text-secondary">
              {dayOf(back.at, now)}
              {back.item && <> · <ShellLink href={feedbackItemPath(orgSlug, projectKey, back.item.key)} className={`${SPECS_LINK} font-mono`}>{back.item.key}</ShellLink></>}
            </span>
          </dd>
        </div>
      </dl>
    </section>
  )
}

/** For work that no release has: since which day it is live, and in which version. */
export function MarkLiveDialog({ busy, problem, now, onMark, onClose }: { busy: boolean; problem: FeedbackProblem | null; now: number; onMark(body: MarkThemeLiveInput): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const today = new Date(now).toISOString().slice(0, 10)
  const first = new Date(now - 365 * 86_400_000).toISOString().slice(0, 10)
  const [day, setDay] = useState(today)
  const [version, setVersion] = useState('')
  const [wasSent, setWasSent] = useState(false)
  const typed = version.trim()
  const isDay = day >= first && day <= today
  const dayProblem = wasSent && !isDay ? t('specs.feedback.desk.live.mark.dayWrong') : null
  const isVersion = MarkThemeLiveBody.safeParse({ version: typed }).success
  const versionProblem = wasSent && !isVersion ? t('specs.feedback.desk.live.mark.versionWrong') : null
  return (
    <SettingsDialog
      title={t('specs.feedback.desk.live.mark.title')}
      description={<p>{t('specs.feedback.desk.live.mark.description')}</p>}
      name="mark-live"
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault()
        setWasSent(true)
        if (!busy && isDay && isVersion) onMark({ ...(day === today ? {} : { on: day }), version: typed || null })
      }}
      actions={
        <>
          <SecondaryButton type="button" onClick={onClose} disabled={busy}>{t('specs.feedback.new.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy || undefined} data-desk-mark-give="">{t('specs.feedback.desk.live.mark.give')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-day`} className="text-label-sm font-medium">{t('specs.feedback.desk.live.mark.day')}</label>
        <input type="date" id={`${id}-day`} value={day} min={first} max={today} disabled={busy} onChange={(event) => setDay(event.target.value)} aria-invalid={dayProblem ? true : undefined} aria-describedby={dayProblem ? `${id}-day-problem` : undefined} className={`${SPECS_FIELD} max-w-48`} data-desk-mark-day="" />
        {dayProblem && <p id={`${id}-day-problem`} className="text-label-sm text-destructive">{dayProblem}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-version`} className="text-label-sm font-medium">{t('specs.feedback.desk.live.mark.version')}</label>
        <input id={`${id}-version`} value={version} maxLength={THEME_LIVE_LIMITS.versionChars} disabled={busy} autoComplete="off" onChange={(event) => setVersion(event.target.value)} aria-invalid={versionProblem ? true : undefined} aria-describedby={`${id}-version-hint${versionProblem ? ` ${id}-version-problem` : ''}`} className={`${SPECS_FIELD} max-w-64`} data-desk-mark-version="" />
        <p id={`${id}-version-hint`} className="text-label-sm text-secondary">{t('specs.feedback.desk.live.mark.versionHint')}</p>
        {versionProblem && <p id={`${id}-version-problem`} className="text-label-sm text-destructive">{versionProblem}</p>}
      </div>
      <FeedbackProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
