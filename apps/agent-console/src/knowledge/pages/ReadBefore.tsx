import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { basePath } from '../address.ts'

/** Some documents have the parts that an older version of the Runtime has made of them. Where they are read again stands on the page of how the base is searched. */
export function ReadBefore({ area, base, count }: { area: string; base: string; count: number }) {
  const { t } = useTexts()
  return (
    <Notice title={t('bases.before', { count })}>
      <p>
        {t('bases.before.short')}{' '}
        <Link to={basePath(area, base, 'how')} className="font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t('bases.before.where')}
        </Link>
      </p>
    </Notice>
  )
}
