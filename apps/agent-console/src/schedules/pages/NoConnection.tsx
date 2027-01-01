import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

/** Nobody can call anything without a connection, so the way to one stands in the place of the form. */
export function NoConnection({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  return (
    <p className="text-label">
      {t('schedules.call.none')}{' '}
      <Link to={areaPath(area.id, 'connections')} className="font-medium underline underline-offset-2">
        {t('schedules.call.none.to')}
      </Link>
    </p>
  )
}
