/** Beside who sees which rows (PRV-3): which ways around it somebody tried, each of them a test, and that nothing of an answer is kept for the next person. */
import { useTranslation } from 'react-i18next'
import { ShieldCheck, UserRoundX } from 'lucide-react'
import { formatNumber } from '../../format'
import { CARD } from '../../cloud/looks'
import { CHIP } from '../Chips'
import { TRIES } from './tries'

const TITLE = 'flex items-center gap-2 text-label-lg font-semibold'

export function TriedCards({ isAlone }: { isAlone: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-labelledby="source-tried" className={`${CARD} flex min-w-0 flex-col gap-1 p-4`} data-tries="">
        <h3 id="source-tried" className={TITLE}><ShieldCheck aria-hidden="true" className="size-4 text-accent" />{t('companyMap.sources.tried.title')}</h3>
        <dl className="flex min-w-0 flex-col divide-y divide-border">
          {TRIES.map(({ key, tried }) => (
            <div key={key} data-tries-of={key.slice(key.lastIndexOf('.') + 1)} className="flex min-w-0 items-center justify-between gap-3 py-2 text-label">
              <dt className="min-w-0 wrap-anywhere">{t(key)}</dt>
              <dd className={`${CHIP} bg-success-tint text-success tabular-nums`}>{t('companyMap.sources.tried.through', { through: formatNumber(0), tried: formatNumber(tried) })}</dd>
            </div>
          ))}
        </dl>
        <p className="pt-1 text-label-sm text-secondary">{t('companyMap.sources.tried.again')}</p>
      </section>
      {!isAlone && (
        <section aria-labelledby="source-between" className={`${CARD} flex min-w-0 flex-col gap-1 p-4`} data-between="">
          <h3 id="source-between" className={TITLE}><UserRoundX aria-hidden="true" className="size-4 text-accent" />{t('companyMap.sources.between.title')}</h3>
          <p className="text-label text-secondary">{t('companyMap.sources.between.nothing')}</p>
        </section>
      )}
    </div>
  )
}
