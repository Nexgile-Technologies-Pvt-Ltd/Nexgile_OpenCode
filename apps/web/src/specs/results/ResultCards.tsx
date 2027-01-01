/**
 * The six numbers of Results (SHL-5), a card for each: its name, the value, how it is against the period before, a small line of the last
 * twelve months, what it was counted from, and one sentence that says how. A press anywhere on a card opens what is behind the number.
 *
 * Where there is too little, a card says so in words and never shows a number. The line under the pointer says one point in words; the
 * same twelve values are a table in the list behind the card, for the keyboard and for a screen reader.
 */
import { useState, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react'
import { RESULT_NUMBERS, type ResultNumber, type ResultNumberName } from '@nexgile/platform-client'
import { resultValue, sayResult, type SaidNumber } from '@nexgile/shared/specs/project-results'
import { SPECS_LINK_ACTION, SPECS_PANEL } from '../components/specs-styles'
import { nearestPoint, trendLines } from './model'

const [WIDTH, HEIGHT, EDGE] = [148, 44, 5]
const TONES: Record<SaidNumber['tone'], string> = { good: 'bg-success-tint text-success', bad: 'bg-info-tint text-info', same: 'bg-foreground/[0.06] text-secondary' }

/** What the card opens: a link around the name, which covers the card. */
export type CardLink = (name: ResultNumberName, words: string) => ReactNode

export interface ResultCardsProps {
  /** Which of the numbers (`shownNumbers`). */
  shown?: readonly ResultNumberName[]
  /** Null while they are counted. */
  numbers: Readonly<Record<ResultNumberName, ResultNumber>> | null
  /** What each of the twelve points is called. */
  points: readonly string[]
  linkOf: CardLink
  isCounting: boolean
  onRetry(): void
}

export function ResultCards({ shown = RESULT_NUMBERS, numbers, points, linkOf, isCounting, onRetry }: ResultCardsProps) {
  const { t } = useTranslation()
  return (
    <ul aria-label={t('specs.results.cards')} className="grid min-w-0 grid-cols-1 gap-3.5 @xl:grid-cols-2 @4xl:grid-cols-3" data-results-cards={numbers ? 'ready' : 'loading'} data-answer-waits={numbers === null ? '' : undefined}>
      {shown.map((name) => (
        <li key={name} className="min-w-0">
          {numbers ? <Card name={name} n={numbers[name]} points={points} linkOf={linkOf} isCounting={isCounting} onRetry={onRetry} /> : <Skeleton />}
        </li>
      ))}
    </ul>
  )
}

/** As high before its number is there as after: a card with little to say would pull up what stands below it. */
const CARD = `${SPECS_PANEL} relative flex h-full min-h-47 min-w-0 flex-col gap-1.5 px-4 py-3`

function Skeleton() {
  const bar = (size: string) => <span className={`block max-w-full rounded bg-foreground/[0.07] motion-safe:animate-pulse ${size}`} />
  return <div aria-hidden="true" className={`${CARD} gap-3`}>{bar('h-4 w-44')}{bar('h-7 w-24')}{bar('h-5 w-20')}{bar('h-3 w-52')}{bar('h-3 w-64')}</div>
}

function Card({ name, n, points, linkOf, isCounting, onRetry }: { name: ResultNumberName; n: ResultNumber } & Omit<ResultCardsProps, 'numbers' | 'shown'>) {
  const { t, i18n } = useTranslation()
  const words = { t, locale: i18n.language || 'en' }
  const said = sayResult(name, n, words)
  const [pointed, setPointed] = useState<number | null>(null)
  const isFailed = n.state === 'failed'
  const at = pointed === null ? null : { name: points[pointed]!, value: resultValue(name, { ...n, state: 'counted', value: n.trend[pointed]! }, words) }
  const hasLine = n.trend.filter((v) => v !== null).length > 1
  const Arrow = said.tone === 'same' || !n.before || n.value === null || n.value === n.before.value ? ArrowRight : n.value < n.before.value ? ArrowDownRight : ArrowUpRight
  return (
    <section
      aria-labelledby={`result-${name}`}
      className={`${CARD} ${isFailed ? '' : 'hover:border-foreground/25 has-[:is(a,button):focus-visible]:ring-2 has-[:is(a,button):focus-visible]:ring-accent'}`}
      data-result={name}
      data-result-state={n.state}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <h2 id={`result-${name}`} className="text-label-sm font-medium wrap-anywhere text-foreground/80">{isFailed ? said.name : linkOf(name, said.name)}</h2>
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            {said.hasValue ? <strong className="text-2xl leading-7 font-semibold tracking-tight tabular-nums" data-result-value="">{said.value}</strong> : <p className="text-label font-medium wrap-anywhere" data-result-value="">{said.value}</p>}
            {said.change && (
              <span className={`inline-flex max-w-full items-center gap-1 rounded-md px-1.5 py-0.5 text-label-sm font-medium ${TONES[said.tone]}`} data-result-change={said.tone}>
                {name !== 'differences' && <Arrow aria-hidden="true" className="size-3.5 shrink-0" />}
                <span className="min-w-0 wrap-anywhere">{said.change}</span>
                {said.toneSays && <span className="sr-only">{said.toneSays}</span>}
              </span>
            )}
          </div>
          {hasLine && <Trend values={n.trend} pointed={pointed} onPoint={setPointed} />}
        </div>
      </div>
      {isFailed ? (
        <button type="button" onClick={onRetry} aria-disabled={isCounting} className={`w-fit pointer-coarse:min-h-11 text-label-sm font-medium text-accent ${SPECS_LINK_ACTION}`} data-result-retry="">{t(isCounting ? 'specs.results.counting' : 'specs.results.retry')}<span className="sr-only"> {said.name}</span></button>
      ) : (
        // one line for both: what the pointer is at takes its place, and nothing moves
        <p className="text-label-sm wrap-anywhere text-foreground/80" data-result-from="">{at ? <span data-result-at={pointed!}>{at.name}: <strong className="font-semibold">{at.value}</strong></span> : said.from}</p>
      )}
      <p className="mt-auto pt-0.5 text-label-sm wrap-anywhere text-muted-foreground" data-result-how="">{said.how}</p>
    </section>
  )
}

/** Above the link of the card only for the pointer that moves: a press on the line opens the list like the rest of the card. */
function Trend({ values, pointed, onPoint }: { values: ReadonlyArray<number | null>; pointed: number | null; onPoint(at: number | null): void }) {
  const pieces = trendLines(values, { width: WIDTH, height: HEIGHT, edge: EDGE })
  const dots = pieces.flat()
  const shown = dots.find((dot) => dot.at === pointed) ?? dots.find((dot) => dot.at === values.length - 1)
  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    onPoint(nearestPoint(values, (event.clientX - box.left - (EDGE / WIDTH) * box.width) / (box.width * (1 - (2 * EDGE) / WIDTH))))
  }
  return (
    <svg aria-hidden="true" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="relative z-[1] h-11 w-28 shrink-0 cursor-pointer overflow-visible text-accent @xs:w-37" onPointerMove={follow} onPointerLeave={() => onPoint(null)} onClick={(event) => event.currentTarget.closest('section')?.querySelector('a')?.click()} data-result-trend={dots.length}>
      <rect width={WIDTH} height={HEIGHT} fill="transparent" />
      {pieces.map((piece) =>
        piece.length === 1 ? <circle key={piece[0]!.at} cx={piece[0]!.x} cy={piece[0]!.y} r={1.75} fill="currentColor" /> : <polyline key={piece[0]!.at} points={piece.map(({ x, y }) => `${x},${y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />,
      )}
      {shown && <circle cx={shown.x} cy={shown.y} r={4} fill="currentColor" className="stroke-raised" strokeWidth={2} data-result-dot={shown.at} />}
    </svg>
  )
}
