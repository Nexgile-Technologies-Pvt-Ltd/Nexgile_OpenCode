/**
 * KNW-4: a block of a transcript as people read it: the time, who speaks, and the words. A line that decided something is marked, and
 * leads to its card. The time plays the recording from there, while that is kept.
 */
import type { MouseEvent, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ListChecks } from 'lucide-react'
import type { MeetingPoint } from '@nexgile/platform-client'
import { clockOf, type ShownLine } from '@nexgile/file-readers/transcript-text'
import type { Span } from '../text-blocks'
import { decidedIn, isAtLine, isMarkedWhole, pointsAtLine, type BlockAt } from './model'

/** What the text of a file needs of the meeting behind it. */
export interface TextOfMeeting {
  /** What was decided in it. */
  points: readonly MeetingPoint[]
  /** Shows the card of a point. */
  onCard(id: string): void
  /** Plays the recording from here; null when it is not kept. */
  onPlay: ((second: number) => void) | null
  shown: { second: number; round: number } | null
  /** The page was opened at words that were said at this second. */
  onOpenedAt(second: number): void
}

const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'
const DECIDED = 'rounded-sm bg-accent-tint text-foreground [box-decoration-break:clone]'

/** Leads from the words to their card. */
export function ToCard({ points, onCard }: { points: readonly MeetingPoint[]; onCard(id: string): void }) {
  const { t } = useTranslation()
  const [first] = points
  if (!first) return null
  const words = t('specs.knowledge.meeting.line.toCard', { what: points.map((p) => p.short).join('; ') })
  return (
    <button type="button" onClick={() => onCard(first.id)} aria-label={words} title={words} className={`ms-1 inline-grid size-6 shrink-0 place-items-center rounded-md align-middle text-accent hover:bg-accent-tint-strong ${FOCUS}`} data-decided-card={first.id}>
      <ListChecks aria-hidden="true" className="size-4" />
    </button>
  )
}

/** Words with the ones that decided something marked in them. `words`: how a span of the text is drawn. */
export function DecidedWords({ text, span, points, onCard, words }: { text: string; span: Span; points: readonly MeetingPoint[]; onCard(id: string): void; words(span: Span): ReactNode }) {
  const spans = decidedIn(text.slice(span.from, span.to), points).map((s) => ({ ...s, from: s.from + span.from, to: s.to + span.from }))
  const pieces: ReactNode[] = []
  let from = span.from
  for (const one of spans) {
    if (one.from > from) pieces.push(<span key={from}>{words({ from, to: one.from })}</span>)
    pieces.push(
      <span key={`d${one.from}`} data-decided={one.points[0]!.id}>
        <span className={DECIDED}>{words(one)}</span>
        <ToCard points={one.points} onCard={onCard} />
      </span>,
    )
    from = one.to
  }
  if (from < span.to) pieces.push(<span key={from}>{words({ from, to: span.to })}</span>)
  return <>{pieces}</>
}

export interface SpokenLinesProps {
  lines: readonly ShownLine[]
  text: string
  meeting: TextOfMeeting
  blockBegins: BlockAt
  words(span: Span): ReactNode
}

export function SpokenLines({ lines, ...rest }: SpokenLinesProps) {
  return (
    <div className="@container flex min-w-0 flex-col gap-0.5" data-spoken-lines="">
      {lines.map((line) => <Line key={line.from} line={line} {...rest} />)}
    </div>
  )
}

function Line({ line, text, meeting, blockBegins, words }: Omit<SpokenLinesProps, 'lines'> & { line: ShownLine }) {
  const { t } = useTranslation()
  const said = text.slice(line.from, line.to)
  const points = pointsAtLine(line, said, meeting.points, blockBegins)
  const isWhole = isMarkedWhole(line, decidedIn(said, points))
  const isDecided = points.length > 0
  const time = clockOf(line.second)
  const { onPlay } = meeting
  /** The whole line leads to its card, as its button does; words that somebody marks to copy them do not. */
  const isShown = !line.isGoingOn && isAtLine(line, meeting.shown?.second ?? null, blockBegins)
  const press = (event: MouseEvent) => {
    if ((event.target as Element).closest('button, a') || (window.getSelection()?.toString() ?? '') !== '') return
    meeting.onCard(points[0]!.id)
  }
  return (
    <div
      className={`grid min-w-0 grid-cols-[3.25rem_minmax(0,1fr)] gap-x-2 rounded-lg px-2 py-1.5 @lg:grid-cols-[3.25rem_minmax(0,8rem)_minmax(0,1fr)] ${isDecided && isWhole ? 'cursor-pointer bg-accent-tint' : ''} ${isShown ? 'outline-2 -outline-offset-2 outline-accent' : ''}`}
      {...(isDecided && isWhole ? { onClick: press } : {})}
      data-spoken-line={line.second}
      data-spoken-shown={isShown ? '' : undefined}
      data-decided={isDecided ? points[0]!.id : undefined}
    >
      {line.isGoingOn ? (
        <span />
      ) : onPlay ? (
        <button type="button" onClick={() => onPlay(line.second)} aria-label={t('specs.knowledge.meeting.line.play', { time })} className={`h-6 justify-self-start rounded-sm text-label-sm tabular-nums text-foreground/70 underline-offset-2 hover:text-foreground hover:underline ${FOCUS}`} data-spoken-play={line.second}>
          {time}
        </button>
      ) : (
        <span className="h-6 text-label-sm leading-6 tabular-nums text-foreground/70">{time}</span>
      )}
      {/* nobody is named: the words begin beside the time */}
      {(line.speaker !== null || line.isGoingOn) && <span className="min-w-0 font-semibold wrap-anywhere @max-lg:empty:hidden" dir="auto">{line.isGoingOn ? '' : line.speaker}</span>}
      <div dir="auto" className={`min-w-0 wrap-anywhere @max-lg:col-start-2 ${line.speaker === null && !line.isGoingOn ? '@lg:col-span-2' : ''}`}>
        {isDecided && !isWhole ? <DecidedWords text={text} span={line} points={points} onCard={meeting.onCard} words={words} /> : words(line)}
        {isDecided && isWhole && <ToCard points={points} onCard={meeting.onCard} />}
      </div>
    </div>
  )
}
