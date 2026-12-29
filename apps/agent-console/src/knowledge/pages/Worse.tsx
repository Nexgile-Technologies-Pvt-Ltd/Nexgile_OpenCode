import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { measurementPath } from '../address.ts'
import type { Measured } from '../testing.ts'

/** The last change of the base has made it worse. The owner has an email about it. */
export function Worse({ area, base, worse: { number, version, lost, won, isOfModel } }: { area: string; base: string; worse: NonNullable<Measured['worse']> }) {
  const { t } = useTexts()
  return (
    <Notice kind="bad" title={isOfModel ? t('bases.worse.model') : t('bases.worse', { version })}>
      <p>
        {t('bases.worse.lost', { count: lost })} {won > 0 && t('bases.worse.won', { count: won })}{' '}
        <Link to={measurementPath(area, base, number, { only: 'lost' })} className="font-medium underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
          {t('bases.worse.which')}
        </Link>
      </p>
    </Notice>
  )
}
