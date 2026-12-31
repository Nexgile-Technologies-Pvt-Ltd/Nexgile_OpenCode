/**
 * The score of an agent day by day, on the whole scale, so that a small fall does not look like a large one. It shows with the mouse or a finger
 * what the table below it has in words, so a screen reader hears one sentence and reads the table.
 */
import { useMemo, useState } from 'react'
import { daysOf } from '../../agents/cost.ts'
import { useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { dayIn, shortDayIn } from '../../ui/time.ts'
import { nounsOf, type WorkKind } from '../kinds.ts'
import { countOf, gapsOf, HIGHEST, LOWEST, problemText, type ScoreDay, type ScoreDays, scoreIn, spanIn } from '../words.ts'

const LINES = [1, 2, 3, 4, 5]
/** Up to here each day has its name below it. */
const MANY_DAYS = 14
/** So close to each other two releases get one name, on a wide page and on a phone. Their share of the width. */
const NAME_NEEDS = { wide: 0.14, narrow: 0.36 }
const heightOf = (score: number): number => ((score - LOWEST) / (HIGHEST - LOWEST)) * 100

interface OneRelease {
  version: string
  /** From 0 to 1, at the time of the day at which it came. */
  at: number
}

export function ScoreChart({ data, kind }: { data: ScoreDays; kind: WorkKind }) {
  const texts = useTexts()
  const { t, language } = texts
  const { from, to, timeZone, warnUnder } = data
  const [over, setOver] = useState<number | null>(null)
  const days = useMemo(() => daysOf({ from, to }), [from, to])
  const byDay = useMemo(() => new Map(data.days.map((day) => [day.day, day])), [data.days])
  const scores = days.map((day) => byDay.get(day)?.average ?? null)
  const judged = data.days.filter(({ average }) => average !== null)
  const releases = data.releases.map(({ version, day, at }): OneRelease => ({ version, at: Math.max(0, (days.indexOf(day) + shareOfDay(at, timeZone)) / days.length) }))
  const label = judged.length === 0
    ? t('quality.chart.none', { ...nounsOf(texts, kind), from: dayIn(language, from), to: dayIn(language, to) })
    : judged.length === 1
      ? t('quality.chart.day', { day: dayIn(language, judged[0]!.day), score: scoreIn(language, judged[0]!.average!) })
      : t('quality.chart', { from: dayIn(language, judged[0]!.day), to: dayIn(language, judged.at(-1)!.day), first: scoreIn(language, judged[0]!.average!), last: scoreIn(language, judged.at(-1)!.average!), count: data.releases.length })
  const dayAt = (index: number): number => ((index + 0.5) / days.length) * 100
  // the name of the limit stands on the side of its line where the newest scores are not
  const newest = scores.slice(-Math.ceil(days.length / 4)).filter((score) => score !== null)
  const isAbove = warnUnder !== null && newest.length > 0 && newest.reduce((sum, score) => sum + score, 0) / newest.length < warnUnder
  return (
    <div role="img" aria-label={label} data-chart className="text-label text-secondary">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 pt-6">
        {/* boxes without a height, so that the middle of each text is at its line */}
        <div className="flex h-44 flex-col-reverse justify-between text-end">
          {LINES.map((line) => (
            <span key={line} className="flex h-0 items-center justify-end tabular-nums">
              {line}
            </span>
          ))}
        </div>
        <div className="relative h-44 touch-pan-y" onPointerLeave={() => setOver(null)}>
          <div className="absolute inset-0 flex flex-col-reverse justify-between">
            {LINES.map((line) => (
              <div key={line} className={`border-t ${line === LOWEST ? 'border-control' : 'border-subtle'}`} />
            ))}
          </div>
          {/* days on which nobody could judge: a gap that says so, and never a low score */}
          {gapsOf(data.days).map((gap) => {
            const first = days.indexOf(gap.from)
            return <div key={gap.from} data-gap className="absolute inset-y-0 bg-fill-hover" style={{ left: `${(first / days.length) * 100}%`, width: `${((days.indexOf(gap.to) - first + 1) / days.length) * 100}%` }} />
          })}
          {releases.map(({ version, at }, index) => (
            <div key={`${version} ${index}`} className="absolute -top-5 bottom-0 border-s border-dashed border-control" style={{ left: `${at * 100}%` }} />
          ))}
          <Names releases={releases} needs={NAME_NEEDS.wide} className="max-sm:hidden" />
          <Names releases={releases} needs={NAME_NEEDS.narrow} className="sm:hidden" />
          {warnUnder !== null && (
            <div className="absolute inset-x-0 border-t-2 border-dashed border-info-solid" style={{ bottom: `${heightOf(warnUnder)}%` }}>
              <span className={`absolute end-0 whitespace-nowrap text-info ${isAbove ? 'bottom-0.5' : 'top-0.5'}`}>{t('quality.chart.limit', { limit: scoreIn(language, warnUnder) })}</span>
            </div>
          )}
          {over !== null && <div className="absolute inset-y-0 border-s border-control" style={{ left: `${dayAt(over)}%` }} />}
          <Line scores={scores} />
          {scores.map((score, index) =>
            // a day that stands alone, the newest one, and the one below the mouse
            score !== null && (over === index || isAlone(scores, index) || scores.slice(index + 1).every((later) => later === null)) ? (
              <span key={days[index]} className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-accent-solid ring-2 ring-paper" style={{ left: `${dayAt(index)}%`, bottom: `${heightOf(score)}%` }} />
            ) : null,
          )}
          <div className="absolute inset-0 flex">
            {days.map((day, index) => (
              <div key={day} data-day={day} onPointerEnter={() => setOver(index)} onPointerDown={() => setOver(index)} className="min-w-0 flex-1" />
            ))}
          </div>
          {over !== null && <Tip kind={kind} day={days[over]!} known={byDay.get(days[over]!)} releases={data.releases.filter(({ day }) => day === days[over]).map(({ version }) => version)} at={dayAt(over)} />}
        </div>
        <Days days={days} />
      </div>
    </div>
  )
}

const isAlone = (scores: ReadonlyArray<number | null>, index: number): boolean => (scores[index - 1] ?? null) === null && (scores[index + 1] ?? null) === null

/** It goes only from one day with a score to the next one beside it. */
function Line({ scores }: { scores: ReadonlyArray<number | null> }) {
  const path = scores.map((score, index) => (score === null ? '' : `${(scores[index - 1] ?? null) === null ? 'M' : 'L'}${((index + 0.5) / scores.length) * 100} ${100 - heightOf(score)}`)).join('')
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible text-accent-solid">
      <path d={path} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Releases that came close to each other are counted: their names are in the table. */
function Names({ releases, needs, className }: { releases: readonly OneRelease[]; needs: number; className: string }) {
  const { t } = useTexts()
  const groups: OneRelease[][] = []
  for (const one of releases) {
    const last = groups.at(-1)
    if (last && one.at - last[0]!.at < needs) last.push(one)
    else groups.push([one])
  }
  return groups.map(([first, ...more]) => {
    const isAtEnd = first!.at > 1 - needs
    return (
      <span key={`${first!.version} ${first!.at}`} className={`absolute -top-6 max-w-40 truncate px-1.5 ${isAtEnd ? '-translate-x-full' : ''} ${className}`} style={{ left: `${first!.at * 100}%` }}>
        {more.length === 0 ? t('quality.chart.release', { version: visible(first!.version) }) : t('quality.chart.releases', { count: more.length + 1 })}
      </span>
    )
  })
}

/** Below the middle of each day, as many as there is room for. */
function Days({ days }: { days: readonly string[] }) {
  const { language } = useTexts()
  const step = Math.max(1, Math.ceil(days.length / MANY_DAYS))
  const stepOnPhone = Math.ceil(days.length / 4)
  // counted from the newest one, which always has its name
  const isNamed = (index: number, each: number): boolean => (days.length - 1 - index) % each === 0
  return (
    <div className="relative col-start-2 mt-2 h-5">
      {days.map((day, index) =>
        isNamed(index, step) || isNamed(index, stepOnPhone) ? (
          <span key={day} className={`absolute -translate-x-1/2 whitespace-nowrap ${isNamed(index, step) ? '' : 'md:hidden'} ${isNamed(index, stepOnPhone) ? '' : 'max-md:hidden'}`} style={{ left: `${((index + 0.5) / days.length) * 100}%` }}>
            {shortDayIn(language, day)}
          </span>
        ) : null,
      )}
    </div>
  )
}

/** Moved back by the same share as it stands from the left, it never leaves the chart. */
function Tip({ kind, day, known, releases, at }: { kind: WorkKind; day: string; known: ScoreDay | undefined; releases: readonly string[]; at: number }) {
  const texts = useTexts()
  const { t, language } = texts
  return (
    <div className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-64 rounded-md border bg-paper px-2 py-1 shadow-elev-1" style={{ left: `${at}%`, transform: `translateX(-${at}%)` }}>
      <p>{dayIn(language, day)}</p>
      <p className="font-semibold text-foreground">{known?.average == null ? t('quality.day.none') : t('quality.score', { score: scoreIn(language, known.average) })}</p>
      <p>{dayText(texts, known, kind)}</p>
      {releases.map((version) => (
        <p key={version} className="wrap-anywhere">{t('quality.chart.release', { version: visible(version) })}</p>
      ))}
      {known !== undefined && known.critical > 0 && <p className="font-medium text-destructive">{t('quality.judges.critical', { ...nounsOf(texts, kind, known.critical), count: known.critical })}</p>}
      {known?.warned != null && <p>{t('quality.day.warned')}</p>}
    </div>
  )
}

/** `20 of 412 runs judged`, or why there is no score. */
export function dayText(texts: ReturnType<typeof useTexts>, day: ScoreDay | undefined, kind: WorkKind): string {
  const { t } = texts
  if (!day || day.runs === 0) return t(`quality.day.noRuns.${kind}`)
  if (day.judged > 0) return countOf(texts, 'quality.day.judged', kind, day)
  if (day.chosen === 0) return t('quality.day.notChosen', { ...nounsOf(texts, kind, day.runs), count: day.runs })
  return day.waits > 0 && day.problem === null ? t('quality.day.waits', { ...nounsOf(texts, kind, day.waits), count: day.waits }) : problemText(texts, day.problem)
}

/** Below the chart, for whoever does not point at it. The newest first. */
export function Gaps({ days, most = 3 }: { days: readonly ScoreDay[]; most?: number }) {
  const texts = useTexts()
  const { t, language } = texts
  const gaps = gapsOf(days).toReversed()
  if (gaps.length === 0) return null
  return (
    <ul className="mt-3 space-y-1 text-label">
      {gaps.slice(0, most).map((gap) => (
        <li key={gap.from}>
          <span className="font-medium">{spanIn(language, gap)}:</span> {gap.isOver ? `${t('quality.gap')} ${problemText(texts, gap.problem)}` : `${t('quality.gap.waits')} ${gap.problem === null ? '' : problemText(texts, gap.problem)}`}
        </li>
      ))}
      {gaps.length > most && <li className="text-secondary">{t('quality.gap.more', { count: gaps.length - most })}</li>}
    </ul>
  )
}

/** How much of its day was over then, from 0 to 1, by the clock of the area. */
export function shareOfDay(at: string, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(Date.parse(at))
  const of = (type: string): number => Number(parts.find((part) => part.type === type)!.value)
  return (of('hour') * 60 + of('minute')) / 1440
}
