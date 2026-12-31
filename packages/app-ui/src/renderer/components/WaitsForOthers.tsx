import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

/**
 * In the place of the buttons of a question, for a person whose own roles do not let them answer it (CTL-3): the question stays readable, and
 * somebody else in the workspace answers.
 */
export function WaitsForOthers({ className }: { className?: string }) {
  const { t } = useTranslation()
  return <div className={cn('text-label-sm text-tertiary', className)} data-testid="waits-for-others">{t('cloud.workspace.waitsForOthers')}</div>
}
