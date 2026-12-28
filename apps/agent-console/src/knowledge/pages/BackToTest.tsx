import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { basePath } from '../address.ts'

export function BackToTest({ area, base }: { area: string; base: string }) {
  const { t } = useTexts()
  return (
    <Link to={basePath(area, base, 'test')} className="mb-2 inline-flex min-h-8 items-center gap-1 text-label underline-offset-2 hover:underline pointer-coarse:min-h-11">
      <span aria-hidden>←</span> {t('bases.tab.test')}
    </Link>
  )
}
