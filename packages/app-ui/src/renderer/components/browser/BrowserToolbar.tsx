/**
 * BrowserToolbar
 *
 * Electron-specific wrapper around the shared BrowserControls component.
 * Derives control state from BrowserInstanceInfo. `readOnly` (a workspace viewer's live view, WEB-08) shows the
 * page's address as text, with no buttons or field that would move the page.
 */

import { Globe } from 'lucide-react'
import { BrowserControls, readableUrl } from '@nexgile/ui'
import type { BrowserInstanceInfo } from '../../../shared/types'

interface BrowserToolbarProps {
  instanceInfo: BrowserInstanceInfo | null
  /** False: the address was refused, and stays in the box */
  onNavigate: (url: string) => void | Promise<boolean>
  onGoBack: () => void
  onGoForward: () => void
  onReload: () => void
  onStop: () => void
  compact?: boolean
  readOnly?: boolean
}

export function BrowserToolbar({
  instanceInfo,
  onNavigate,
  onGoBack,
  onGoForward,
  onReload,
  onStop,
  compact = false,
  readOnly = false,
}: BrowserToolbarProps) {
  if (readOnly) {
    const url = readableUrl(instanceInfo?.url ?? '')
    return (
      <div data-browser-address="" className="flex h-auto shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 py-1.5">
        <Globe className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] leading-[1.875rem] text-foreground/70" title={url}>{url}</span>
      </div>
    )
  }
  return (
    <BrowserControls
      url={instanceInfo?.url ?? ''}
      loading={instanceInfo?.isLoading ?? false}
      canGoBack={instanceInfo?.canGoBack ?? false}
      canGoForward={instanceInfo?.canGoForward ?? false}
      onNavigate={onNavigate}
      onGoBack={onGoBack}
      onGoForward={onGoForward}
      onReload={onReload}
      onStop={onStop}
      compact={compact}
      showProgressBar={!compact}
      className={
        compact
          ? 'h-auto px-1.5 py-0.5 rounded-[8px] border border-foreground/10 bg-background/70 min-w-0'
          : 'h-auto px-2 py-1.5 border-b border-border bg-background/80'
      }
    />
  )
}
