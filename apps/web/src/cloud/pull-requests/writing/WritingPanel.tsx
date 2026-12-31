/** **Ask** and **Decide** (PRQ-5): a column beside the changes where the window has room for it, else a sheet that the two buttons of the page open. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { CARD } from '../../looks'

export type PanelPart = 'ask' | 'decide'
/** The fields of the panel, so that a button or a key can put the focus there. */
export const PANEL = { ask: 'pull-request-ask', askTitle: 'pull-request-ask-title', decide: 'pull-request-review-text', decideTitle: 'pull-request-decide-title' } as const
export const focusPart = (part: PanelPart): void => {
  const field = document.getElementById(part === 'ask' ? PANEL.ask : PANEL.decide) ?? document.getElementById(part === 'ask' ? PANEL.askTitle : PANEL.decideTitle)
  field?.focus({ preventScroll: true })
  field?.scrollIntoView({ block: 'nearest' })
}

export function WritingPanel({ isBeside, open, onClose, children }: { isBeside: boolean; /** The part that somebody asked for; null: the sheet is closed. */ open: PanelPart | null; onClose(): void; children: ReactNode }) {
  const { t } = useTranslation()
  if (isBeside) return <aside aria-label={t('web.pullRequests.panel')} className={`${CARD} sticky top-3 flex max-h-[calc(100dvh-5.5rem)] flex-col gap-5 overflow-y-auto p-4`} data-panel="beside">{children}</aside>
  return (
    <Dialog open={open !== null} onOpenChange={(isOpen) => { if (!isOpen) onClose() }}>
      <DialogContent
        className="top-0 right-0 left-auto flex h-dvh max-h-dvh max-w-md translate-x-0 translate-y-0 flex-col gap-5 overflow-y-auto rounded-none font-sans sm:max-w-md" aria-describedby={undefined} data-panel="sheet"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (open) focusPart(open)
        }}
      >
        <DialogTitle className="sr-only">{t('web.pullRequests.panel')}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  )
}
