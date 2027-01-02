import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

/** The way from the page of the cost to the one that stands beside a bill. */
export function ToBill({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={areaPath(area, 'cost', 'bill')} className="underline underline-offset-2">
      {t('agents.cost.bill.to')}
    </Link>
  )
}
