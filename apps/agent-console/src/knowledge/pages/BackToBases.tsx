/** The way from a page of one knowledge base, or of several, to the list of all. */
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { basesPath } from '../address.ts'

export function BackToBases({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={basesPath(area)} className="inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('bases.title')}
    </Link>
  )
}
