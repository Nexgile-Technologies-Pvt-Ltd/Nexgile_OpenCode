/** On a stop that ends runs: how many it has ended, and how many of them have left something in other systems, with the way to these (#2215). */
import { type AreaOfMe, isHere } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

const EVERY_MS = 5000

export interface EndedRunsProps {
  area: Pick<AreaOfMe, 'id' | 'features'>
  stop: string
}

export function EndedRuns({ area, stop }: EndedRunsProps) {
  const { t } = useTexts()
  const { data } = useAnswer('stops.ended', { params: { area: area.id, stop } }, { every: EVERY_MS })
  // none yet: it ends them one after the other, in the next seconds
  if (!data || data.runs === 0) return null
  const list = areaPath(area.id, 'runs')
  const canAsk = isHere({ feature: 'runs' }, area)
  return (
    <p data-ended-runs="">
      {t('runs.behind.ended', { count: data.runs })}{' '}
      {data.left === 0 ? t('runs.behind.ended.none') : t('runs.behind.ended.left', { count: data.left })}{' '}
      <Link to={`${list}?${new URLSearchParams({ search: stop, ...(data.left > 0 && canAsk && { has: 'left' }) })}`} className="font-medium underline underline-offset-2">
        {t(data.left > 0 && canAsk ? 'runs.behind.show' : 'runs.behind.showAll')}
      </Link>
    </p>
  )
}
