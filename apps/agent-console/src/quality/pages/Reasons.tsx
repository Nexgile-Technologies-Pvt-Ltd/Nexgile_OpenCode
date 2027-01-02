/** Why something was not good, in groups: the same judge with the same result, the most frequent one first. A press shows what is meant (EVA-3). */
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { SeverityMark } from '../../ui/SeverityMark.tsx'
import { resultText } from '../results.ts'
import type { ReasonOfDays } from '../words.ts'

/** What the list below it is narrowed to: `judge` and `result` of the address. */
export interface ReasonAsked { judge: string; result: string | null }
export const reasonIn = (query: URLSearchParams): ReasonAsked | null => {
  const judge = query.get('judge')
  return judge === null || judge === '' ? null : { judge, result: /^\d{1,3}$/.test(query.get('result') ?? '') ? query.get('result') : null }
}
const isAsked = ({ id, result }: ReasonOfDays, asked: ReasonAsked | null): boolean => asked !== null && asked.judge === id && asked.result === (result === null ? null : String(result))

export function Reasons({ reasons, asked, pathOf }: { reasons: readonly ReasonOfDays[]; asked: ReasonAsked | null; /** Null: all of them. */ pathOf(reason: ReasonAsked | null): string }) {
  const texts = useTexts()
  const { t } = texts
  return (
    <ul data-reasons className="divide-y divide-subtle rounded-lg border bg-paper text-label">
      {reasons.map((one) => {
        const { id, title, result, least, most, means, severity, times } = one
        const isShown = isAsked(one, asked)
        return (
          <li key={`${id} ${result}`} className={`relative flex items-baseline justify-between gap-4 px-4 py-2.5 hover:bg-fill-hover ${isShown ? 'bg-accent-tint' : ''}`}>
            <span className="min-w-0 wrap-anywhere">
              <Link to={pathOf(isShown ? null : { judge: id, result: result === null ? null : String(result) })} aria-current={isShown ? 'true' : undefined} className="font-medium underline underline-offset-2 after:absolute after:inset-0">
                {visible(title)}{result !== null && `: ${resultText(texts, { result, least, most, problem: null })}`}
              </Link>
              {severity !== null && <> <SeverityMark severity={severity} /></>}
              {means !== null && <span className="block text-secondary">{visible(means)}</span>}
            </span>
            <span className="shrink-0 tabular-nums">{t('quality.reasons.times', { count: times })}</span>
          </li>
        )
      })}
    </ul>
  )
}
