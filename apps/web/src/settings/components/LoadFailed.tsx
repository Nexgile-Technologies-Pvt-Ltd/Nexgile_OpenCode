/** A read that failed on a settings page: its words (`settingsProblem`, or the page's own `problemOf`) and Retry. A 401 shows nothing. */
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

export function LoadFailed({ error, onRetry, name, problemOf = settingsProblem }: { error: unknown; onRetry(): void; name?: string; problemOf?: (error: unknown) => SettingsProblem }) {
  const { t } = useTranslation()
  const problem = problemOf(error)
  if (problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-load-failed={name}>
      <Notice>{t(problem.key, problem.values)}</Notice>
      <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>
    </div>
  )
}
