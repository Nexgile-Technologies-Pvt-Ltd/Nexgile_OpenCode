import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { CornerDownRight, Reply } from 'lucide-react'
import {
  Island,
  IslandContentView,
  IslandFollowUpContentView,
  type IslandTransitionConfig,
} from '../ui'
import { cn } from '../../lib/utils'
import { clampIslandAnchorX, getDefaultIslandWidthEstimate } from './island-motion'
import { useTranslation } from 'react-i18next'

export type AnnotationIslandView = 'compact' | 'confirm-follow-up'
export type AnnotationIslandMode = 'edit' | 'view'

export interface AnnotationIslandMenuProps {
  anchor: { x: number; y: number } | null
  sourceKey: string
  replayNonce: number
  isVisible: boolean
  /** Render via React portal to document.body (default). Disable inside modal/dialog contexts. */
  usePortal?: boolean
  activeView: AnnotationIslandView
  mode: AnnotationIslandMode
  draft: string
  onDraftChange: (next: string) => void
  /**
   * Start a note on the selection (Follow-up, or Comment in a review): the button after Reply. A
   * chat answer has none: its selection offers Reply alone, as Claude does; plans and reviews keep
   * their notes.
   */
  onOpenFollowUp?: () => void
  /** Reply to the selection: a Reply button before Follow-up; none without it */
  onReply?: () => void
  onCancel: () => void
  onRequestBack?: () => boolean
  onRequestEdit: () => void
  onSubmit: (value: string) => void
  onSubmitAndSend?: (value: string) => void
  onDelete?: () => void
  sendMessageKey?: 'enter' | 'cmd-enter'
  transitionConfig: IslandTransitionConfig
  onExitComplete?: () => void
  zIndex?: React.CSSProperties['zIndex']
  overlayZIndex?: React.CSSProperties['zIndex']
  commentMode?: boolean
}

export function AnnotationIslandMenu({
  anchor,
  sourceKey,
  replayNonce,
  isVisible,
  activeView,
  mode,
  draft,
  onDraftChange,
  onOpenFollowUp,
  onReply,
  onCancel,
  onRequestBack,
  onRequestEdit,
  onSubmit,
  onSubmitAndSend,
  onDelete,
  sendMessageKey = 'enter',
  transitionConfig,
  onExitComplete,
  zIndex = 'var(--z-island, 400)',
  overlayZIndex,
  usePortal = true,
  commentMode = false,
}: AnnotationIslandMenuProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const [activeViewSize, setActiveViewSize] = React.useState<{ width: number; height: number } | null>(null)

  // Keep blocker behind the island menu when consumers pass a custom numeric zIndex
  // (for example TurnCard uses zIndex=50). Otherwise fall back to the semantic island token.
  const resolvedOverlayZIndex = React.useMemo<React.CSSProperties['zIndex']>(() => {
    if (overlayZIndex != null) return overlayZIndex
    if (typeof zIndex === 'number') return zIndex - 1
    return 'var(--z-island-overlay, 390)'
  }, [overlayZIndex, zIndex])

  const anchorX = React.useMemo(() => {
    if (typeof window === 'undefined') return 0
    if (!anchor) return window.innerWidth / 2

    const width = activeViewSize?.width ?? getDefaultIslandWidthEstimate()
    return clampIslandAnchorX(anchor.x, width)
  }, [anchor, activeViewSize])

  if (!anchor) return null

  const planEditor = commentMode && activeView === 'confirm-follow-up' && typeof window !== 'undefined'
  const maxInputHeight = planEditor ? Math.min(320, Math.max(56, window.innerHeight - 160)) : 320

  const menuNode = (
    <div
      ref={menuRef}
      data-ca-annotation-island="true"
      className="fixed"
      style={{
        zIndex,
        left: anchorX,
        top: planEditor
          ? Math.max(12, Math.min(anchor.y, window.innerHeight - maxInputHeight - 112))
          : Math.max(36, anchor.y),
        transform: planEditor ? 'translateX(-50%)' : 'translate(-50%, -100%)',
      }}
    >
      <Island
        key={sourceKey}
        activeViewId={activeView}
        radius={12}
        // Solid, as the app's menus and popovers: a see-through, blurred surface let the selected
        // words behind it show through the Reply button
        className="bg-floating"
        onActiveViewSizeChange={setActiveViewSize}
        isVisible={isVisible}
        onExitComplete={onExitComplete}
        replayEntryKey={`${sourceKey}:${replayNonce}`}
        replayOnVisible="always"
        transitionConfig={transitionConfig}
        dialogBehavior="back-or-close"
        onRequestBack={onRequestBack}
        onRequestClose={onCancel}
        overlayZIndex={resolvedOverlayZIndex}
      >
        <IslandContentView id="compact" anchorX="center" anchorY="bottom">
          <div className="p-1 flex items-center gap-1">
            {onReply && (
              <button
                type="button"
                onClick={onReply}
                data-testid="selection-reply"
                className={cn(
                  'h-[1.875rem] px-2.5 rounded-[8px] text-[0.8125rem] font-medium inline-flex items-center gap-1.5',
                  'text-foreground/85 hover:text-foreground hover:bg-foreground/5',
                  'focus:outline-none focus-visible:ring-1 focus-visible:ring-ring'
                )}
              >
                <Reply className="h-3.5 w-3.5" />
                <span>{t('chat.reply.action')}</span>
              </button>
            )}
            {onOpenFollowUp && (
            <button
              type="button"
              onClick={onOpenFollowUp}
              className={cn(
                'h-[1.875rem] px-2.5 rounded-[8px] text-[0.8125rem] font-medium inline-flex items-center gap-1.5',
                'text-foreground/85 hover:text-foreground hover:bg-foreground/5',
                'focus:outline-none focus-visible:ring-1 focus-visible:ring-ring'
              )}
            >
              <CornerDownRight className="h-3.5 w-3.5" />
              <span>{t(commentMode ? 'markdownReview.comment' : 'chat.followUp')}</span>
            </button>
            )}
          </div>
        </IslandContentView>

        <IslandFollowUpContentView
          id="confirm-follow-up"
          mode={mode}
          value={draft}
          onValueChange={onDraftChange}
          onCancel={onCancel}
          onRequestEdit={onRequestEdit}
          onSubmit={onSubmit}
          onSubmitAndSend={onSubmitAndSend}
          onDelete={onDelete}
          title={t(commentMode ? 'markdownReview.comment' : 'chat.followUp')}
          submitLabel={t('common.save')}
          placeholder={t(commentMode ? 'markdownReview.commentPlaceholder' : 'chat.annotationPlaceholder')}
          maxInputHeight={maxInputHeight}
          sendMessageKey={sendMessageKey}
          lockScroll
          blockOutsideInteraction
        />
      </Island>
    </div>
  )

  return usePortal ? ReactDOM.createPortal(menuNode, document.body) : menuNode
}
