import { useTranslation } from 'react-i18next'
import { Waypoints } from 'lucide-react'
import { ListEmpty } from '../../settings/components/SettingsList'

/** Whoever may only look asks no source, and which ones there are is not for them. It is no mistake: nothing is tried again. */
export function MayNotAsk() {
  const { t } = useTranslation()
  return <ListEmpty icon={Waypoints} title={t('companyMap.ask.waits.right.title')}>{t('companyMap.ask.waits.right.others')}</ListEmpty>
}
