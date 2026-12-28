/**
 * KNW-4: one thing that a meeting decided: its page, what changes there, where that is in the tree, and the minute in which it was said.
 * The tick says whether **Suggest these changes** takes it. A decision that says the opposite of its page shows both.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Play, TextSearch } from 'lucide-react'
import type { MeetingPoint, MeetingPointProblem } from '@nexgile/platform-client'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { canMove, canTake, changeWords, outcomeWords, pageHref, placeWords, resultHref, timeWords, titleOfPlace, type PageAddress } from './model'

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
export const LINK = `rounded-sm text-accent underline underline-offset-2 ${FOCUS}`

const PROBLEMS: Record<MeetingPointProblem, string> = {
  changed: 'specs.knowledge.meeting.problem.changed',
  there: 'specs.knowledge.meeting.problem.there',
  words_gone: 'specs.knowledge.meeting.problem.wordsGone',
  page_gone: 'specs.knowledge.meeting.problem.pageGone',
  full: 'specs.knowledge.meeting.problem.full',
  not_allowed: 'specs.knowledge.meeting.problem.notAllowed',
  personal_data: 'specs.knowledge.meeting.problem.personalData',
  failed: 'specs.knowledge.meeting.problem.failed',
}

/** Plays the minute, or shows it in the text where there is no recording any more. */
export function MinuteButton({ second, hasRecording, onShow }: { second: number; hasRecording: boolean; onShow(second: number): void }) {
  const { t } = useTranslation()
  const time = clockOf(second)
  const Icon = hasRecording ? Play : TextSearch
  const words = t(hasRecording ? 'specs.knowledge.meeting.line.play' : 'specs.knowledge.meeting.line.show', { time })
  return (
    <button type="button" onClick={() => onShow(second)} aria-label={words} title={words} className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/[0.05] px-2 text-label-sm tabular-nums hover:bg-foreground/10 ${FOCUS}`} data-meeting-minute={second}>
      <Icon aria-hidden="true" className="size-3" />
      {time}
    </button>
  )
}

/** The words of the meeting that a point rests on, and who said them. */
export function Said({ point }: { point: MeetingPoint }) {
  const { t } = useTranslation()
  const who = point.speaker ?? (point.second === null ? null : t('specs.knowledge.meeting.participant'))
  return (
    <figure className="min-w-0" data-meeting-said="">
      <blockquote className="border-s-2 border-border ps-2 wrap-anywhere" dir="auto">{point.quote}</blockquote>
      {who !== null && <figcaption className="ps-2 text-foreground/70">{point.second === null ? who : t('specs.knowledge.meeting.saidBy', { name: who, time: clockOf(point.second) })}</figcaption>}
    </figure>
  )
}

export interface MeetingCardProps {
  point: MeetingPoint
  at: PageAddress
  me: string
  /** The person may set ticks and choose places. */
  mayTake: boolean
  isBusy: boolean
  /** **Put them elsewhere** was pressed: every card has a way to another page. */
  isMoving: boolean
  hasRecording: boolean
  onTick(ticked: boolean): void
  onMove(): void
  onShow(second: number): void
}

export function MeetingCard({ point, at, me, mayTake, isBusy, isMoving, hasRecording, onTick, onMove, onShow }: MeetingCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { place } = point
  const isTakeable = mayTake && canTake(point)
  const isAgainst = point.kind === 'against'
  const time = timeWords(t, point)
  const outcome = outcomeWords(t, point, me)
  const href = resultHref(at, point) ?? (point.state === 'done' ? null : pageHref(at, place))
  const isDone = point.state === 'done'
  const title = place ? titleOfPlace(place) : point.short
  return (
    <li
      className={`scroll-my-3 rounded-xl border px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-accent ${isAgainst ? 'border-info/50' : 'border-border'}`}
      tabIndex={-1}
      aria-labelledby={`${id}-title ${id}-change`}
      data-meeting-card={point.id}
      data-meeting-kind={point.kind}
      data-meeting-state={point.state}
      data-meeting-problem={point.problem ?? undefined}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        {isTakeable && (
          <input id={`${id}-tick`} type="checkbox" checked={point.ticked} disabled={isBusy} onChange={(event) => onTick(event.target.checked)} aria-labelledby={`${id}-title ${id}-change`} className="mt-1 size-4 shrink-0 accent-accent-solid" data-meeting-tick="" />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-start gap-2">
            <label id={`${id}-title`} htmlFor={isTakeable ? `${id}-tick` : undefined} className="min-w-0 flex-1 font-semibold wrap-anywhere" dir="auto">{title}</label>
            {point.second !== null && <MinuteButton second={point.second} hasRecording={hasRecording} onShow={onShow} />}
          </div>
          <label id={`${id}-change`} htmlFor={isTakeable ? `${id}-tick` : undefined} className="wrap-anywhere" dir="auto" data-meeting-change="">{changeWords(t, point)}</label>
          {place && (
            <p className="text-label-sm text-foreground/70 wrap-anywhere" dir="auto" data-meeting-place={place.type}>
              {placeWords(t, place)}
            </p>
          )}
          {time !== null && <p className="text-label-sm text-foreground/70 wrap-anywhere" data-meeting-time="">{time}</p>}
          {isAgainst && (
            <dl className="mt-1 flex min-w-0 flex-col gap-1 text-label-sm" data-meeting-sides="">
              <div><dt className="font-medium">{t('specs.knowledge.meeting.sides.page')}</dt><dd className="wrap-anywhere" dir="auto">{point.was}</dd></div>
              <div><dt className="font-medium">{t('specs.knowledge.meeting.sides.meeting')}</dt><dd className="wrap-anywhere" dir="auto">{point.text}</dd></div>
            </dl>
          )}
          {isAgainst && !isDone && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.meeting.sides.then')}</p>}
          {outcome !== null && (
            <p className="text-label-sm wrap-anywhere" data-meeting-outcome="">
              {outcome} {isDone && href !== null && <ShellLink href={href} className={LINK} data-meeting-result={point.result!.type}>{t('specs.knowledge.meeting.open')}</ShellLink>}
            </p>
          )}
          {point.problem !== null && !isDone && <p className="text-label-sm text-destructive wrap-anywhere" data-meeting-why="">{t(PROBLEMS[point.problem])}</p>}
          <details className="text-label-sm" data-meeting-words="">
            <summary className={`min-h-6 w-fit cursor-pointer rounded-sm py-0.5 text-foreground/70 ${FOCUS}`}>{t('specs.knowledge.meeting.words')}</summary>
            <div className="flex min-w-0 flex-col gap-2 pb-1 pt-1">
              <Said point={point} />
              {!isAgainst && point.was !== null && <p className="wrap-anywhere"><span className="font-medium">{t('specs.knowledge.meeting.now')}</span> <span dir="auto">{point.was}</span></p>}
              {!isAgainst && point.text !== '' && <p className="wrap-anywhere"><span className="font-medium">{t('specs.knowledge.meeting.then')}</span> <span dir="auto">{point.text}</span></p>}
              {!isDone && href !== null && <ShellLink href={href} className={`${LINK} w-fit`} data-meeting-page="">{t(place?.type === 'phase' ? 'specs.knowledge.meeting.openPlan' : 'specs.knowledge.meeting.openPage')}</ShellLink>}
            </div>
          </details>
          {isMoving && mayTake && canMove(point) && (
            <SecondaryButton onClick={onMove} disabled={isBusy} aria-label={t('specs.knowledge.meeting.move.of', { what: point.short })} aria-haspopup="dialog" className="mt-1 self-start" data-meeting-move="">
              {t('specs.knowledge.meeting.move.choose')}
            </SecondaryButton>
          )}
        </div>
      </div>
    </li>
  )
}
