import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { MonitorPlay } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '../ui/StyledDropdown'
import { HTML_PREVIEW_BUTTONS, uiPreviewName, type HtmlPreviewFile } from './ui-preview-files'

const BUTTON = 'inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[8px] text-[0.8125rem] text-foreground/70 bg-foreground/[0.04] hover:bg-foreground/[0.08] hover:text-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/**
 * The Preview buttons under a finished turn (MSH-03, ART-05 #238): one per page the turn wrote or
 * edited, at most five, the rest under "+N more".
 */
export function HtmlPreviewButtons({ files, onOpen }: { files: readonly HtmlPreviewFile[]; onOpen: (file: HtmlPreviewFile) => void }) {
  const { t } = useTranslation()
  if (files.length === 0) return null
  const shown = files.slice(0, HTML_PREVIEW_BUTTONS)
  const more = files.slice(HTML_PREVIEW_BUTTONS)
  return (
    <div role="group" aria-label={t('chat.uiPreview.label')} className="flex flex-wrap gap-1.5" data-testid="html-preview-buttons">
      {shown.map(file => (
        <button
          key={file.path}
          type="button"
          data-ui-preview={file.uiDesigner ? file.path : undefined}
          data-html-preview={file.path}
          title={file.path}
          onClick={() => onOpen(file)}
          className={BUTTON}
        >
          <MonitorPlay className="w-3.5 h-3.5" />
          {t('chat.uiPreview.open', { name: uiPreviewName(file.path) })}
        </button>
      ))}
      {more.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={BUTTON} data-testid="html-preview-more" aria-label={t('chat.htmlPreview.moreLabel', { count: more.length })}>
              {t('chat.htmlPreview.more', { count: more.length })}
            </button>
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="start" minWidth="min-w-56" sideOffset={6}>
            {more.map(file => (
              <StyledDropdownMenuItem key={file.path} onSelect={() => onOpen(file)} data-html-preview={file.path} title={file.path}>
                <MonitorPlay className="h-3.5 w-3.5" />
                {t('chat.uiPreview.open', { name: uiPreviewName(file.path) })}
              </StyledDropdownMenuItem>
            ))}
          </StyledDropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}
