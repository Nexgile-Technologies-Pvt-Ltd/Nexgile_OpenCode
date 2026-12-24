/**
 * The list of a marketplace whose load failed (a dropped connection to the workspace): it says so and loads again.
 * "No servers match your search" stood there, as if the search had been answered.
 */
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Spinner } from '@nexgile/ui'

export function MarketplaceLoadFailed({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="flex flex-col items-center gap-3 px-6 py-8 text-center text-label text-secondary" data-testid="marketplace-load-failed">
      {message}
      <Button size="sm" variant="secondary" onClick={onRetry} disabled={retrying}>
        {retrying ? <Spinner className="text-sm" /> : null}
        {t('mcpMarketplace.retry')}
      </Button>
    </div>
  )
}
