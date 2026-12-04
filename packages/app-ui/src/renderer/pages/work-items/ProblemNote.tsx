/**
 * A Nexgile Cloud problem in the Work items view (HND-03, #435): the words of `problemView` and what it offers (Sign in,
 * Open in browser for the terms, Retry, Take over). `role="status"` so a screen reader hears it once it appears.
 */
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import type { WorkItemsProblem } from '@nexgile/shared/cloud/work-items'
import { isOpenableUrl, problemView } from './work-items-view'

export function ProblemNote({
  problem,
  onRetry,
  onSignIn,
  onTakeOver,
  compact = false,
}: {
  problem: WorkItemsProblem
  onRetry?: () => void
  onSignIn?: () => void
  onTakeOver?: () => void
  compact?: boolean
}) {
  const { t } = useTranslation()
  const view = problemView(problem)
  return (
    <div
      role="status"
      className={cn('flex flex-wrap items-center gap-2 text-label', compact ? 'rounded-md bg-fill-hover px-3 py-2' : 'max-w-md flex-col text-center')}
      data-testid="work-items-problem"
      data-problem={problem.code === 'tool' ? `tool:${problem.toolCode}` : problem.code}
    >
      <span className="text-secondary">{t(view.key, view.values)}</span>
      <span className="flex gap-2">
        {view.offer === 'signIn' && onSignIn && (
          <Button type="button" size="sm" onClick={onSignIn} data-testid="work-items-sign-in">{t('specs.workItems.desktop.signInTitle')}</Button>
        )}
        {view.offer === 'openTerms' && isOpenableUrl(view.url) && (
          <Button type="button" size="sm" variant="secondary" onClick={() => void window.electronAPI.openUrl(view.url!)}>{t('specs.workItems.desktop.openInBrowser')}</Button>
        )}
        {view.offer === 'takeOver' && onTakeOver && (
          <Button type="button" size="sm" variant="secondary" onClick={onTakeOver} data-testid="work-item-take-over">{t('specs.workItems.desktop.takeOver')}</Button>
        )}
        {(view.offer === 'retry' || view.offer === 'openTerms') && onRetry && (
          <Button type="button" size="sm" variant="ghost" onClick={onRetry}>{t('specs.workItems.page.retry')}</Button>
        )}
      </span>
    </div>
  )
}
