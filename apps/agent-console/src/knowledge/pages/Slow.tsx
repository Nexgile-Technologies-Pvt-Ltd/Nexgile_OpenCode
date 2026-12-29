import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { momentIn } from '../../ui/time.ts'
import type { OneBase } from '../words.ts'

/** The database lacks the index for so many parts, or is still building it: since when a search takes seconds, and how far the index is. */
export function Slow({ slow: { since, isBuilding, percent }, timeZone }: { slow: NonNullable<OneBase['slow']>; timeZone: string }) {
  const { t, language } = useTexts()
  return (
    <Notice title={t('bases.slow', { at: momentIn(language, Date.parse(since), timeZone) })} data-slow={isBuilding ? 'building' : 'missing'}>
      <p>
        {!isBuilding ? t('bases.slow.missing') : percent === null ? t('bases.slow.building') : t('bases.slow.building.percent', { percent })} {t('bases.slow.until')}
      </p>
    </Notice>
  )
}
