/**
 * What an update makes of an MCP server installed from the marketplace, before it is made.
 *
 * Most updates are a newer version of the same program or address and never get here. This one starts another
 * program, connects to another address, or has a finding of the security scan that the installed one has not: the
 * person sees both, as the install dialog showed the first, and decides.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, KeyRound, ShieldAlert } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useRegisterModal } from '@/context/ModalContext'
import type { McpUpdateReview } from '@nexgile/shared/catalog/types'
import { writtenOut } from '@nexgile/shared/utils/written-out'

export function McpUpdateReviewDialog({ name, review, onConfirm, onCancel }: {
  name: string
  review: McpUpdateReview
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  useRegisterModal(true, onCancel)
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onCancel() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="mcp-update-review">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-info" aria-hidden />
            {t('mcpMarketplace.updateReview.title', { name })}
          </DialogTitle>
          <DialogDescription>{t('mcpMarketplace.updateReview.description')}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1">
          {([['before', review.before], ['after', review.after]] as const).map(([key, target]) => (
            <div key={key} className="rounded-lg border border-subtle px-3 py-2.5">
              <div className="text-label font-medium text-foreground">
                {key === 'after' && review.version
                  ? t('mcpMarketplace.updateReview.afterVersion', { version: review.version })
                  : t(`mcpMarketplace.updateReview.${key}`)}
              </div>
              <code className="mt-1.5 block break-all font-mono text-mono-ui text-foreground" data-testid={`mcp-update-${key}`}>{writtenOut(target)}</code>
            </div>
          ))}
          {review.findings.length > 0 && (
            <ul className="flex flex-col gap-1" aria-label={t('mcpInstall.findings')}>
              {review.findings.map((finding, index) => (
                <li key={index} className="flex items-start gap-1.5 text-label text-info">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  <span>{finding.message}</span>
                </li>
              ))}
            </ul>
          )}
          {review.givesCredentials && (
            <p className="flex items-start gap-1.5 text-label text-info">
              <KeyRound className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{t('mcpMarketplace.updateReview.credentials')}</span>
            </p>
          )}
          <p className="text-label-sm text-muted-foreground">{t('mcpInstall.trustWarning')}</p>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={onConfirm}>{t('mcpMarketplace.updateReview.confirm')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
