/**
 * CodePreviewOverlay - Overlay for code file preview (Read/Write tools)
 *
 * Uses PreviewOverlay for presentation and ShikiCodeViewer for syntax highlighting.
 * File path badge provides "Open" / "Reveal in {file manager}" via PlatformContext.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen, PenLine } from 'lucide-react'
import { PreviewOverlay } from './PreviewOverlay'
import { ContentFrame } from './ContentFrame'
import { ShikiCodeViewer } from '../code-viewer/ShikiCodeViewer'
import { useLoadErrorBanner, type FileTooLargeDetail } from './load-error'

export interface CodePreviewOverlayProps {
  /** Whether the overlay is visible */
  isOpen: boolean
  /** Callback when the overlay should close */
  onClose: () => void
  /** The code content to display */
  content: string
  /** File path for language detection and display */
  filePath: string
  /** Language for syntax highlighting (auto-detected if not provided) */
  language?: string
  /** Mode: 'read' or 'write' */
  mode?: 'read' | 'write'
  /** Starting line number (default: 1) */
  startLine?: number
  /** The line to open at, and the last of several (a link to `src/main.rs:49-61`) */
  focusLine?: number
  focusEndLine?: number
  /** Total lines in original file (for display) */
  totalLines?: number
  /** Number of lines shown */
  numLines?: number
  /** Theme mode */
  theme?: 'light' | 'dark'
  /** Error message if tool failed */
  error?: string
  /** WEB-09: the web host did not read the file because one answer cannot carry it */
  tooLarge?: FileTooLargeDetail | null
  /** Render inline without dialog (for playground) */
  embedded?: boolean
  /** Original shell command (for Codex reads) - shown above code */
  command?: string
}

export function CodePreviewOverlay({
  isOpen,
  onClose,
  content,
  filePath,
  language,
  mode = 'read',
  startLine = 1,
  focusLine,
  focusEndLine,
  totalLines,
  numLines,
  theme = 'light',
  error,
  tooLarge,
  embedded,
  command,
}: CodePreviewOverlayProps) {
  const { t } = useTranslation()
  const errorBanner = useLoadErrorBanner({ label: mode === 'write' ? t('preview.code.writeFailed') : t('preview.code.readFailed'), message: error, tooLarge, filePath })

  // Build subtitle with line info
  const subtitle =
    startLine !== undefined && totalLines !== undefined && numLines !== undefined
      ? t('preview.code.linesOf', { startLine, numLines: startLine + numLines - 1, totalLines })
      : undefined

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      theme={theme}
      typeBadge={{
        icon: mode === 'write' ? PenLine : BookOpen,
        label: mode === 'write' ? 'Write' : 'Read',
        variant: mode === 'write' ? 'amber' : 'blue',
      }}
      filePath={filePath}
      subtitle={subtitle}
      error={errorBanner}
      embedded={embedded}
      className="bg-foreground-3"
    >
      {/* Show command if present (Codex reads via shell commands) */}
      {command && (
        <div className="px-6 mb-4">
          <div className="w-full">
            <div className="bg-background shadow-minimal rounded-[8px] px-4 py-3 font-mono">
              <div className="text-xs font-semibold text-muted-foreground/70 mb-1">{t('preview.code.command')}</div>
              <div className="text-sm text-foreground overflow-x-auto">
                <span className="text-muted-foreground select-none">$ </span>
                <span>{command}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Nothing was read: the banner says why, and an empty file would say something else */}
      {!(errorBanner && !content) && (
        <ContentFrame title={t('overlay.code')}>
          <div>
            <ShikiCodeViewer
              code={content}
              filePath={filePath}
              language={language}
              startLine={startLine}
              focusLine={focusLine}
              focusEndLine={focusEndLine}
              theme={theme}
            />
          </div>
        </ContentFrame>
      )}
    </PreviewOverlay>
  )
}
