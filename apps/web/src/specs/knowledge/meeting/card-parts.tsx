/** What the cards of **From this meeting** share: the minute, the words that were said, and why something could not be written. */
import { useTranslation } from 'react-i18next'
import { Play, TextSearch } from 'lucide-react'
import type { MeetingPoint, MeetingPointProblem } from '@nexgile/platform-client'
import { clockOf } from '@nexgile/file-readers/transcript-text'

export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
export const LINK = `rounded-sm text-accent underline underline-offset-2 ${FOCUS}`

export const PROBLEMS: Record<MeetingPointProblem, string> = {
  changed: 'specs.knowledge.meeting.problem.changed',
  there: 'specs.knowledge.meeting.problem.there',
  words_gone: 'specs.knowledge.meeting.problem.wordsGone',
  page_gone: 'specs.knowledge.meeting.problem.pageGone',
  full: 'specs.knowledge.meeting.problem.full',
  not_allowed: 'specs.knowledge.meeting.problem.notAllowed',
  personal_data: 'specs.knowledge.meeting.problem.personalData',
  failed: 'specs.knowledge.meeting.problem.failed',
  waits: 'specs.knowledge.meeting.problem.waits',
  declined: 'specs.knowledge.meeting.problem.declined',
}

/** Plays the minute, or shows it in the text where there is no recording any more. `words`: what is said there. */
export function MinuteButton({ second, hasRecording, onShow, words }: { second: number; hasRecording: boolean; onShow(second: number): void; words?: string }) {
  const { t } = useTranslation()
  const time = clockOf(second)
  const Icon = hasRecording ? Play : TextSearch
  const label = t(hasRecording ? 'specs.knowledge.meeting.line.play' : 'specs.knowledge.meeting.line.show', { time })
  return (
    <button type="button" onClick={() => onShow(second)} aria-label={label} title={words ?? label} className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/[0.05] px-2 text-label-sm tabular-nums hover:bg-foreground/10 ${FOCUS}`} data-meeting-minute={second}>
      <Icon aria-hidden="true" className="size-3" />
      {time}
    </button>
  )
}

/** The words of the meeting that a point rests on, and who said them. */
export function Said({ point }: { point: Pick<MeetingPoint, 'speaker' | 'second' | 'quote'> }) {
  const { t } = useTranslation()
  const who = point.speaker ?? (point.second === null ? null : t('specs.knowledge.meeting.participant'))
  return (
    <figure className="min-w-0" data-meeting-said="">
      <blockquote className="border-s-2 border-border ps-2 wrap-anywhere" dir="auto">{point.quote}</blockquote>
      {who !== null && <figcaption className="ps-2 text-foreground/70">{point.second === null ? who : t('specs.knowledge.meeting.saidBy', { name: who, time: clockOf(point.second) })}</figcaption>}
    </figure>
  )
}
