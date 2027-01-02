/** What a tab of the company map shows while the map has no entry. */
import { Waypoints } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export function EmptyMap() {
  const { t } = useTranslation()
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-2 px-4 py-16 text-center" data-map-empty="">
      <Waypoints aria-hidden="true" strokeWidth={1.6} className="size-8 text-accent" />
      <h2 className="text-label-lg font-semibold">{t('companyMap.empty.title')}</h2>
      <p className="text-label text-secondary">{t('companyMap.empty.text')}</p>
    </div>
  )
}
