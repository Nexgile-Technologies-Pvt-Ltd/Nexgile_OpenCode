/**
 * The chat header's Export button (issue #4): save the chat as Markdown, HTML
 * or PDF where the user picks. Exports are local files; nothing is uploaded.
 * Side effects come from `useSessionMenuActions`, shared with the session menus.
 */

import { useTranslation } from 'react-i18next'
import { FileCode, FileDown, FileText, Info } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
  StyledDropdownMenuSeparator,
} from '@/components/ui/styled-dropdown'
import { PanelHeaderCenterButton } from '@/components/ui/PanelHeaderCenterButton'
import { useSessionMenuActions } from '@/hooks/useSessionMenuActions'
import type { SessionMeta } from '@/atoms/sessions'
import { getDocUrl } from '@nexgile/shared/docs/doc-links'
import { useHostCapabilities } from '@/host'

const EXPORT_PATH = 'M8 8.53809C6.74209 8.60866 5.94798 8.80911 5.37868 9.37841C4.5 10.2571 4.5 11.6713 4.5 14.4997V15.4997C4.5 18.3282 4.5 19.7424 5.37868 20.6211C6.25736 21.4997 7.67157 21.4997 10.5 21.4997H13.5C16.3284 21.4997 17.7426 21.4997 18.6213 20.6211C19.5 19.7424 19.5 18.3282 19.5 15.4997V14.4997C19.5 11.6713 19.5 10.2571 18.6213 9.37841C18.052 8.80911 17.2579 8.60866 16 8.53809M12 14V3.5M9.5 5.5C9.99903 4.50411 10.6483 3.78875 11.5606 3.24093C11.7612 3.12053 11.8614 3.06033 12 3.06033C12.1386 3.06033 12.2388 3.12053 12.4394 3.24093C13.3517 3.78875 14.001 4.50411 14.5 5.5'

export function ChatExportMenu({ item, open, onOpenChange }: { item: SessionMeta; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const actions = useSessionMenuActions({ item })
  // PDF export prints in the desktop app; the web app adds it with WEB-09
  const canSavePdf = useHostCapabilities().isMethodAvailable('savePdfFile')
  const openDocs = () => window.electronAPI.openUrl(getDocUrl('sharing'))

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <PanelHeaderCenterButton
          aria-label={t('chat.export')}
          icon={<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d={EXPORT_PATH} /></svg>}
        />
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent data-session-header-popup="" align="end" sideOffset={8}>
        <StyledDropdownMenuItem onClick={actions.exportMarkdown}>
          <FileDown className="h-3.5 w-3.5" />
          <span className="flex-1">{t('sessionMenu.exportMarkdown')}</span>
        </StyledDropdownMenuItem>
        <StyledDropdownMenuItem onClick={actions.exportHtml}>
          <FileCode className="h-3.5 w-3.5" />
          <span className="flex-1">{t('sessionMenu.exportHtml')}</span>
        </StyledDropdownMenuItem>
        {canSavePdf && (
          <StyledDropdownMenuItem onClick={actions.exportPdf}>
            <FileText className="h-3.5 w-3.5" />
            <span className="flex-1">{t('sessionMenu.exportPdf')}</span>
          </StyledDropdownMenuItem>
        )}
        <StyledDropdownMenuSeparator />
        <StyledDropdownMenuItem onClick={openDocs}>
          <Info className="h-3.5 w-3.5" />
          <span className="flex-1">{t('chat.learnMore')}</span>
        </StyledDropdownMenuItem>
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
