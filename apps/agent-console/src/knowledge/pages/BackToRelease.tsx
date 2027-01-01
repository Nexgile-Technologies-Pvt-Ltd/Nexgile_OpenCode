/** On the page of a base that somebody has made for a release: what it still needs, and the way back to the release. */
import { useState } from 'react'
import { areaPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { forgetWanted, wantedBy } from '../wanted-by.ts'

export function BackToRelease({ area, base: { id, inUse } }: { area: string; base: { id: string; inUse: number } }) {
  const { t } = useTexts()
  const [release] = useState(() => wantedBy(area, id))
  if (release === null) return null
  return (
    <div className="mt-3 mb-4">
      <Notice kind={inUse > 0 ? 'good' : 'info'} data-back-to-release="">
        {t(inUse > 0 ? 'bases.for.ready' : 'bases.for.waits')}{' '}
        <Link to={areaPath(area, 'releases', release)} onClick={() => forgetWanted(area, id)} className="font-medium underline underline-offset-2">
          {t('bases.for.go')}
        </Link>
      </Notice>
    </div>
  )
}
