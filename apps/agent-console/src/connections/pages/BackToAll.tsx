/** The way back to the list of all connections. It stands alone, so that the page of one of them does not load how a new one is added. */
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { connectionsPath } from '../address.ts'

export function BackToAll({ area, find }: { area: string; find?: string }) {
  const { t } = useTexts()
  return (
    <Link to={connectionsPath(area, find)} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label text-secondary underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('connect.back')}
    </Link>
  )
}
