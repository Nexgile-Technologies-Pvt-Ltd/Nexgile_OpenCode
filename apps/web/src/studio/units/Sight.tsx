/** Who sees something in one place and in another (ORG-3), before somebody moves it there. */
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { StudioUnitSight } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'

type Some = StudioUnitSight['gain']

/** "Eddie Editor, Mia Member and 4 more" */
export function someWords(t: TFunction, { total, names }: Some): string {
  const more = total - names.length
  return formatList(more > 0 && names.length > 0 ? [...names, t('studio.access.refused.more', { count: more, number: formatNumber(more) })] : names)
}

const countWords = (t: TFunction, number: number | null): string => (number === null ? t('studio.unit.sight.everybody') : t('studio.unit.sight.people', { count: number, number: formatNumber(number) }))

export function Sight({ sight: { before, after, gain, lose } }: { sight: StudioUnitSight }) {
  const { t } = useTranslation()
  if (gain.total === 0 && lose.total === 0) return <p data-unit-sight="same">{t('studio.unit.sight.same')}</p>
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1.5 wrap-anywhere" data-unit-sight="other">
      {before !== after && <li data-sight="numbers">{t('studio.unit.sight.numbers', { before: countWords(t, before), after: countWords(t, after) })}</li>}
      {([['gain', gain], ['lose', lose]] as const).map(([which, some]) => some.total > 0 && (
        <li key={which} data-sight={which} data-total={some.total}>
          {t(which === 'gain' ? 'studio.unit.sight.gain' : 'studio.unit.sight.lose', { count: some.total, number: formatNumber(some.total) })} {some.names.length > 0 && <span dir="auto" className="text-secondary">{someWords(t, some)}</span>}
        </li>
      ))}
    </ul>
  )
}
