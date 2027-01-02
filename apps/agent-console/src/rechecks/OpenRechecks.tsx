/** Above the list of the runs: that people look again at some of them, and the way there. Nothing where nobody does. */
import { useAnswer, useTexts } from '../state/console.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { recheckPath, rechecksPath } from './paths.ts'
import { progressText, WAY } from './words.ts'

const SHOWN = 3

export function OpenRechecks({ area }: { area: string }) {
  const texts = useTexts()
  const { t } = texts
  // also those that are ended: whoever looks for the proof finds the way to them
  const { data } = useAnswer('rechecks.list', { params: { area }, query: { limit: SHOWN + 1 } }, { every: 60_000 })
  if (!data || data.rechecks.length === 0) return null
  const open = data.rechecks.filter(({ ended }) => ended === null).slice(0, SHOWN)
  return (
    <p data-open-rechecks className="mb-4 flex flex-wrap items-baseline gap-x-4 text-label">
      {open.map((recheck) => (
        <span key={recheck.id} className="min-w-0 wrap-anywhere">
          <Link to={recheckPath(area, recheck.id)} className={WAY}><bdi>{visible(recheck.name)}</bdi></Link> <span className="text-secondary tabular-nums">{progressText(texts, recheck)}</span>
        </span>
      ))}
      <Link to={rechecksPath(area)} className={WAY}>{t('rechecks.all')}</Link>
    </p>
  )
}
