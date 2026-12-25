import { LoadingRows, LoadingStatus } from '../../shell/LoadingState'
import { useTranslation } from 'react-i18next'

export function SettingsLoading() {
  const { t } = useTranslation()
  return <LoadingStatus>{t('web.shell.loading')}</LoadingStatus>
}

export function SettingsTableSkeleton() {
  const { t } = useTranslation()
  return <LoadingRows label={t('web.shell.loading')} />
}
