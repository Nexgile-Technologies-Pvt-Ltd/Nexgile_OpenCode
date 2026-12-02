/** A read that failed on a settings page: its words (`settingsProblem`) and Retry. A 401 shows nothing. */
import { useTranslation } from 'react-i18next'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { settingsProblem } from '../settings-errors'

export function LoadFailed({ error, onRetry, name }: { error: unknown; onRetry(): void; name?: string }) {
  const { t } = useTranslation()
  const problem = settingsProblem(error)
  if (problem.silent) return null
  return (
    <div className="flex flex-col items-start gap-2" data-load-failed={name}>
      <Notice>{t(problem.key, problem.values)}</Notice>
      <SecondaryButton onClick={onRetry}>{t('cloud.common.retry')}</SecondaryButton>
    </div>
  )
}
