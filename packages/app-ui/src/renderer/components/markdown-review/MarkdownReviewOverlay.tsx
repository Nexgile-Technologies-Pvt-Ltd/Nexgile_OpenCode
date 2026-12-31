/**
 * Markdown Review for a file on disk: docked beside a chat, with an overlay
 * fallback when there is no chat panel to host it.
 *
 * Reads the file and re-reads it every second while open, so edits the agent
 * makes (for example after "Edit with agent" or "Send comments") show up.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { MessageSquareText, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PreviewOverlay } from '@nexgile/ui'
import { MarkdownReview, type MarkdownReviewSendTarget } from './MarkdownReview'
import { fileErrorText } from '@/lib/file-error'

const RELOAD_INTERVAL_MS = 1000

export interface MarkdownReviewOverlayProps {
  filePath: string
  dock?: boolean
  sessionId?: string
  /** Content already read by the opener, shown until the first read finishes. */
  initialContent?: string | null
  onClose: () => void
  theme?: 'light' | 'dark'
  onSendToAgent: (message: string) => Promise<void> | void
  sendTarget: MarkdownReviewSendTarget
  onOpenUrl?: (url: string) => void
  onOpenFile?: (path: string) => void
}

export function MarkdownReviewOverlay({
  filePath,
  dock = false,
  sessionId,
  initialContent,
  onClose,
  theme,
  onSendToAgent,
  sendTarget,
  onOpenUrl,
  onOpenFile,
}: MarkdownReviewOverlayProps) {
  const { t } = useTranslation()
  const [content, setContent] = useState<string | null>(initialContent ?? null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const read = () => {
      window.electronAPI.readFile(filePath)
        .then(text => {
          if (cancelled) return
          setError(null)
          setContent(prev => (prev === text ? prev : text))
        })
        .catch(err => {
          if (!cancelled) setError(fileErrorText(t, err, filePath))
        })
    }
    read()
    const timer = setInterval(read, RELOAD_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [filePath])

  useEffect(() => {
    if (!dock) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [dock, onClose])

  if (dock) return <section aria-label={t('markdownReview.markdownPreview')} data-markdown-preview-dock className="flex h-full w-1/2 min-w-[360px] shrink-0 flex-col border-l border-subtle bg-background @max-[719px]/chatpage:order-first @max-[719px]/chatpage:h-3/5 in-data-compact:h-full! @max-[719px]/chatpage:shrink @max-[719px]/chatpage:w-full @max-[719px]/chatpage:min-w-0 @max-[719px]/chatpage:border-l-0 @max-[719px]/chatpage:border-b">
    <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-subtle px-3">
      <span className="truncate text-label font-medium" title={filePath}>{filePath.split(/[\\/]/).pop()} · {t('overlay.preview')}</span>
      <button type="button" aria-label={t('common.close')} onClick={onClose} className="rounded p-1.5 text-secondary hover:bg-fill-hover"><X aria-hidden className="size-4" /></button>
    </div>
    {error && <p role="alert" className="px-4 py-2 text-label-sm text-destructive">{error}</p>}
    {content !== null && <MarkdownReview key={filePath} filePath={filePath} content={content} sessionId={sessionId} onSendToAgent={onSendToAgent} sendTarget={sendTarget} onOpenUrl={onOpenUrl} onOpenFile={onOpenFile} />}
  </section>

  return (
    <PreviewOverlay
      isOpen
      onClose={onClose}
      theme={theme}
      typeBadge={{ icon: MessageSquareText, label: t('markdownReview.badge'), variant: 'blue' }}
      filePath={filePath}
      error={error && content === null ? { label: t('markdownReview.readError'), message: error } : undefined}
    >
      <div className="px-6 pb-2">
        <div
          className="mx-auto w-full max-w-[1240px] rounded-[16px] bg-background shadow-strong overflow-hidden"
          style={{ height: 'calc(100vh - 120px)' }}
        >
          {content !== null && (
            <MarkdownReview
              key={filePath}
              sessionId={sessionId}
              filePath={filePath}
              content={content}
              onSendToAgent={onSendToAgent}
              sendTarget={sendTarget}
              onOpenUrl={onOpenUrl}
              onOpenFile={onOpenFile}
            />
          )}
        </div>
      </div>
    </PreviewOverlay>
  )
}
