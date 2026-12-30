/** What a program reads when a limit holds it back: the headers that programs know, and the reason. */
import { useId } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { Link } from '../../ui/Link.tsx'
import { type Budget, highestOf } from '../words.ts'

const NOW: Record<Budget['per'], string> = { hour: 'this hour', day: 'today', week: 'this week', month: 'this month', any_60_minutes: 'any 60 minutes', any_24_hours: 'any 24 hours', any_7_days: 'any 7 days' }
/** Where the area has no limit for a key yet. */
const EXAMPLE: Pick<Budget, 'per' | 'what' | 'limit'> = { per: 'any_60_minutes', what: 'runs', limit: '600' }
const SOON_MS = 212_000

/** As the Runtime answers (docs/agents/budgets.md#what-a-program-reads), with the numbers of a limit of this area for keys, when there is one. */
export function heardBy(budgets: readonly Budget[], now: number): { headers: string; body: string } {
  const ofKeys = budgets.filter((one) => one.for === 'access_key' && one.what !== 'money' && Number(one.limit) > 0 && one.atEnd !== 'warn')
  // one that is reached now says the most, and then one for a single key
  const [shown] = ofKeys.toSorted((a, b) => Number(highestOf(b)?.isFull ?? false) - Number(highestOf(a)?.isFull ?? false) || Number(b.whose !== null) - Number(a.whose !== null))
  const { per, what, limit } = shown ?? EXAMPLE
  const until = (shown && highestOf(shown)?.roomAt) ?? new Date(now + SOON_MS).toISOString()
  const seconds = Math.max(1, Math.ceil((Date.parse(until) - now) / 1000))
  const own = { what, limit: Number(highestOf(shown ?? { all: null, each: null })?.limit ?? limit), left: 0 }
  return {
    headers: ['429 Too Many Requests', `RateLimit-Limit: ${own.limit}`, `RateLimit-Remaining: ${own.left}`, `RateLimit-Reset: ${seconds}`, `Retry-After: ${seconds}`].join('\n'),
    body: JSON.stringify({ error: { code: 'too_many', reason: 'budget_over', message: `The budget of this access key for ${NOW[per]} is used up. …`, budget: { for: 'access_key', per, until, own, seconds } } }, null, 1).replace(/\n\s*/g, ' '),
  }
}

export function Heard({ area, budgets, now }: { area: AreaOfMe; budgets: readonly Budget[]; now: number }) {
  const { t } = useTexts()
  const id = useId()
  const { headers, body } = heardBy(budgets, now)
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper p-4">
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('budgets.heard')}
      </h2>
      <div lang="en" translate="no" className="space-y-1 rounded-md bg-fill-selected px-3 py-2 font-mono text-label-sm">
        <p className="flex flex-wrap gap-x-6">
          {headers.split('\n').map((line) => (
            <span key={line} className="wrap-anywhere">{line}</span>
          ))}
        </p>
        <p className="wrap-anywhere">{body}</p>
      </div>
      <p className="mt-2 text-label text-secondary">
        {t('budgets.heard.more')}
        {area.features?.includes('programs') && (
          <>
            {' '}
            <Link to={areaPath(area.id, 'programs')} className="underline underline-offset-2">
              {t('programs.title')}
            </Link>
          </>
        )}
      </p>
    </section>
  )
}
