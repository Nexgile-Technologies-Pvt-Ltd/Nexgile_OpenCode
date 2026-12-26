import * as React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { LoadedPage } from '@nexgile/shared/pages/types'
import { PageGrantList } from './PageGrantList'

/** "Approved actions": what an older page's own view lets the person see and take back (see PageGrantList). */

interface PageGrantsDialogProps {
  workspaceId: string
  page: LoadedPage
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function PageGrantsDialog({ workspaceId, page, open, onOpenChange }: PageGrantsDialogProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)

  return (
    <Dialog open={open} onOpenChange={next => { if (!busy) onOpenChange(next) }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('pages.grants.manage')}</DialogTitle>
          <DialogDescription>{t('pages.grants.manageDescription', { name: page.config.name })}</DialogDescription>
        </DialogHeader>
        <PageGrantList workspaceId={workspaceId} page={page} onBusyChange={setBusy} />
      </DialogContent>
    </Dialog>
  )
}
