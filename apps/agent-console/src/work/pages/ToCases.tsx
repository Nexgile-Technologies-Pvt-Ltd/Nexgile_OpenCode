import { workPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'

/** The way back from a page that belongs to the list. */
export function ToCases({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={workPath(area, 'cases')} className="mb-2 inline-flex min-h-9 items-center self-start text-label underline underline-offset-2 pointer-coarse:min-h-11">
      {t('work.cases.all')}
    </Link>
  )
}
