/**
 * DocumentFormattedMarkdownOverlay - Fullscreen view for reading AI responses and plans
 *
 * Renders markdown content in a document-like format with:
 * - Content card as wide as the overlay (less its 24px gutters)
 * - Copy button via FullscreenOverlayBase's built-in copyContent prop
 * - Optional "Plan" header variant
 * - Optional filePath badge with dual-trigger menu (Open / Reveal in {file manager})
 *
 * Background and scenic blur are provided by FullscreenOverlayBase.
 * Uses FullscreenOverlayBase for portal, traffic lights, ESC handling, and header.
 */

import { ListTodo } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Markdown, type FileOpenHandler } from '../markdown'
import type { AnnotationV1 } from '@nexgile/core'
import type { ExternalOpenAnnotationRequest } from '../annotations/use-annotation-interaction-controller'
import { FullscreenOverlayBase } from './FullscreenOverlayBase'
import type { OverlayTypeBadge } from './FullscreenOverlayBaseHeader'
import { AnnotatableMarkdownDocument } from './AnnotatableMarkdownDocument'
import { toolErrorLabel } from './tool-error-label'

export interface DocumentFormattedMarkdownOverlayProps {
  /** The content to display (markdown) */
  content: string
  /** Whether the overlay is open */
  isOpen: boolean
  /** Called when overlay should close */
  onClose: () => void
  /** Variant: 'response' (default) or 'plan' (shows header) */
  variant?: 'response' | 'plan'
  /** Callback for URL clicks */
  onOpenUrl?: (url: string) => void
  /** Callback for file path clicks */
  onOpenFile?: FileOpenHandler
  /** Optional file path — shows badge with "Open" / "Reveal in {file manager}" menu */
  filePath?: string
  /** Optional type badge — tool/format indicator (e.g. "Write") shown in header */
  typeBadge?: OverlayTypeBadge
  /** Canonical tool identity; display titles may be model-generated. */
  errorToolName?: string
  /** Optional error message — renders a tinted error banner above the content card */
  error?: string
  /** Optional session id used for annotation payload source metadata */
  sessionId?: string
  /** Optional message id; when present with callbacks, overlay becomes annotatable */
  messageId?: string
  /** Persisted annotations for the message */
  annotations?: AnnotationV1[]
  /** Callback to add annotation */
  onAddAnnotation?: (messageId: string, annotation: AnnotationV1) => void
  /** Callback to remove annotation */
  onRemoveAnnotation?: (messageId: string, annotationId: string) => void
  /** Callback to update annotation */
  onUpdateAnnotation?: (messageId: string, annotationId: string, patch: Partial<AnnotationV1>) => void
  /** Input send key behavior used by follow-up editor */
  sendMessageKey?: 'enter' | 'cmd-enter'
  /** Whether source content is currently streaming (affects annotation eligibility parity) */
  isStreaming?: boolean
  /** Optional external request to open a specific annotation */
  openAnnotationRequest?: ExternalOpenAnnotationRequest | null
  /** Plan review controls shown beside the formatted document. */
  reviewPanel?: ReactNode
  /** Render inside the chat's side panel, without a modal or fullscreen layer. */
  inline?: boolean
}

export function DocumentFormattedMarkdownOverlay({
  content,
  isOpen,
  onClose,
  variant = 'response',
  onOpenUrl,
  onOpenFile,
  filePath,
  typeBadge,
  errorToolName,
  error,
  sessionId,
  messageId,
  annotations,
  onAddAnnotation,
  onRemoveAnnotation,
  onUpdateAnnotation,
  sendMessageKey = 'enter',
  isStreaming = false,
  openAnnotationRequest,
  reviewPanel,
  inline = false,
}: DocumentFormattedMarkdownOverlayProps) {
  const { t } = useTranslation()
  const document = (
      <div className={inline ? 'flex min-h-0 flex-1 flex-col' : 'min-h-full flex flex-col justify-center px-6 py-16'}>
        {/* Content card - my-auto centers vertically when content is small, flows naturally when large */}
        <div className={inline ? 'flex min-h-0 flex-1 flex-col' : reviewPanel ? 'w-full my-auto grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]' : 'w-full my-auto'}>
        {inline && reviewPanel && <aside aria-label={t('markdownReview.commentsRegion')} className="relative z-floating-menu shrink-0 border-b border-subtle bg-background" data-plan-preview-review>{reviewPanel}</aside>}
        <div className={inline ? 'min-h-0 min-w-0 flex-1 overflow-auto bg-background' : 'bg-background rounded-[16px] shadow-strong min-w-0 w-full h-fit'}>
          {/* Plan header (variant="plan" only) */}
          {variant === 'plan' && (
            <div className="px-4 py-2 border-b border-border/30 flex items-center gap-2 bg-success/5 rounded-t-[16px]">
              <ListTodo className="w-3 h-3 text-success" />
              <span className="text-[0.8125rem] font-medium text-success">{t('preview.document.plan')}</span>
            </div>
          )}

          {/* Content area */}
          <div className={inline ? 'p-4' : 'px-10 pt-8 pb-8'}>
            <div className="text-sm">
              {messageId && onAddAnnotation ? (
                <AnnotatableMarkdownDocument
                  commentMode={variant === 'plan'}
                  annotationPortal={inline}
                  content={content}
                  sessionId={sessionId}
                  messageId={messageId}
                  annotations={annotations}
                  onAddAnnotation={onAddAnnotation}
                  onRemoveAnnotation={onRemoveAnnotation}
                  onUpdateAnnotation={onUpdateAnnotation}
                  onOpenUrl={onOpenUrl}
                  onOpenFile={onOpenFile}
                  sendMessageKey={sendMessageKey}
                  islandZIndex={420}
                  openAnnotationRequest={openAnnotationRequest}
                  isStreaming={isStreaming}
                />
              ) : (
                <Markdown
                  mode="minimal"
                  onUrlClick={onOpenUrl}
                  onFileClick={onOpenFile}
                  hideFirstMermaidExpand={false}
                >
                  {content}
                </Markdown>
              )}
            </div>
          </div>
        </div>
        {!inline && reviewPanel && (
          <aside aria-label={t('markdownReview.commentsRegion')} className="min-w-0 rounded-[16px] bg-background shadow-strong lg:sticky lg:top-16" data-plan-preview-review>
            <div className="px-4 py-3 text-label font-medium">{t('markdownReview.commentsHeading')}</div>
            {reviewPanel}
          </aside>
        )}
        </div>
      </div>
  )
  if (inline) return isOpen ? document : null
  return (
    <FullscreenOverlayBase
      isOpen={isOpen}
      onClose={onClose}
      accessibleTitle={t('overlay.preview')}
      filePath={filePath}
      typeBadge={typeBadge}
      copyContent={content}
      error={error ? { label: toolErrorLabel(errorToolName, typeBadge?.label), message: error } : undefined}
    >
      {document}
    </FullscreenOverlayBase>
  )
}
