/**
 * Full-window Markdown Review (#25) for a file on disk: what opens when a .md
 * file is opened from the chat (a link, or the agent's Write of a .md file).
 *
 * Reads the file and re-reads it every second while open, so edits the agent
 * makes (for example after "Edit with agent" or "Send comments") show up.
 */

import * as React from 'react'
import { useEffect, useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PreviewOverlay } from '@nexgile/ui'
import { MarkdownReview, type MarkdownReviewSendTarget } from './MarkdownReview'

const RELOAD_INTERVAL_MS = 1000

export interface MarkdownReviewOverlayProps {
  filePath: string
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
          if (!cancelled) setError(err instanceof Error ? err.message : String(err))
        })
    }
    read()
    const timer = setInterval(read, RELOAD_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [filePath])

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
