/**
 * How judges marked the runs of an agent in the last days (EVA-8): one line, the last mark beside it, and a sentence for whoever hears the page. The scale is the
 * same for every agent, from 1 to 5, so that two lines can be compared, and a day without marks leaves the line as it is.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { TrendingDown, TrendingUp } from 'lucide-react'
import { STUDIO_ALL_FINDINGS_LIMITS as L, type StudioAgentOfFindings } from '@nexgile/platform-client'
import { markNumber, trendOf, trendWords } from './words'

const WIDTH = 114
const HEIGHT = 28
/** Half of the line and of the last point stay inside. */
const EDGE = 4
const [LEAST, MOST] = [1, 5]
const DAY = 86_400_000

const LOOKS = { falls: { look: 'text-destructive', icon: TrendingDown }, rises: { look: 'text-success', icon: TrendingUp }, stays: { look: 'text-success', icon: null } } as const

/** `to`: the last day of the line, "2026-12-31". */
export function Spark({ marks, to }: { marks: NonNullable<StudioAgentOfFindings['marks']>; to: string }) {
  const { t } = useTranslation()
  const id = useId()
  const trend = trendOf(marks)
  if (!trend) return <span className="text-secondary">{t('studio.findings.all.trend.none')}</span>
  const last = Date.parse(to)
  const x = (day: string): number => WIDTH - EDGE - (Math.max(0, Math.min(L.days, (last - Date.parse(day)) / DAY)) / L.days) * (WIDTH - 2 * EDGE)
  const y = (mean: number): number => EDGE + ((MOST - Math.max(LEAST, Math.min(MOST, mean))) / (MOST - LEAST)) * (HEIGHT - 2 * EDGE)
  const points = marks.map(({ day, mean }) => [x(day), y(mean)] as const)
  const words = trendWords(t, trend, L.days)
  const { look, icon: Icon } = LOOKS[trend.trend]
  const end = points.at(-1)!
  return (
    <span className="inline-flex max-w-full items-center gap-2 @min-[60rem]:-my-1" data-trend={trend.trend}>
      <svg role="img" aria-labelledby={`${id}-words`} width={WIDTH} height={HEIGHT} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className={`shrink-0 ${look}`}>
        <title id={`${id}-words`}>{words}</title>
        <polyline points={points.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={end[0]} cy={end[1]} r={2.75} fill="currentColor" />
      </svg>
      <span aria-hidden="true" className="inline-flex items-center gap-1 text-secondary tabular-nums">{markNumber(trend.to)}{Icon && <Icon className={`size-3.5 ${look}`} />}</span>
    </span>
  )
}
