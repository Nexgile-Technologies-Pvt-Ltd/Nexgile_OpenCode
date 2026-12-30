/** The mark of an item or a phase that was taken over from the history of the code (PAS-2): it was not planned here, and it never counts as work of today. */
import { useTranslation } from 'react-i18next'

export const PAST_CHIP = 'shrink-0 rounded-sm bg-foreground/5 px-1.5 text-label-sm text-secondary'

export function FromPastMark({ className = PAST_CHIP }: { className?: string }) {
  const { t } = useTranslation()
  return <span className={className} title={t('specs.pastWork.markTitle')} data-from-past="">{t('specs.pastWork.mark')}</span>
}
