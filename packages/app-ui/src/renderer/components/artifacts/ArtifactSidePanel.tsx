/**
 * The artifact side panel beside a chat (ART-22, #255): the artifact the person opened from a card
 * (or the agent just made), to the right of the transcript like the Plan column. Its left edge
 * resizes it (the width is kept on this device); Esc closes it while the focus is inside; on a narrow
 * chat page (< 900px) it is a sheet over the transcript instead of squeezing it. It shows
 * `ArtifactView` in its compact panel form, which follows `artifacts:changed`, so an agent update
 * shows the new version in place.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { SidePaneEdge, useSidePaneWidth } from '@/components/app-shell/SidePaneEdge'
import { cn } from '@/lib/utils'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import type { ArtifactPanelState } from '@/atoms/artifact-panel'
import { ArtifactView } from './ArtifactView'

const WIDTH_KEY = 'nexgile.artifactPanel.width'
export const ARTIFACT_PANEL_DEFAULT_WIDTH = 520
const MIN_WIDTH = 320
const MAX_WIDTH = 1200

interface ArtifactSidePanelProps {
  state: ArtifactPanelState
  onClose: () => void
  onShown: (shown: { name: string; version: number } | null) => void
  /** Called after Esc closed the panel, to give the keyboard back to the chat */
  onEscape?: () => void
  /** The chat the panel is beside (ART-49: Ask to change and Ask agent use it) */
  sessionId?: string
}

export const ArtifactSidePanel = React.forwardRef<HTMLElement, ArtifactSidePanelProps>(function ArtifactSidePanel(
  { state, onClose, onShown, onEscape, sessionId },
  ref,
) {
  const { t } = useTranslation()
  const { width, setWidth, keep } = useSidePaneWidth(WIDTH_KEY, MIN_WIDTH, MAX_WIDTH)

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape') return
    // A menu or dialog of the panel closes first; a field that used the key (the name being
    // renamed) keeps it. A tooltip's Escape (it marks the key used) still closes the panel.
    if (hasOpenOverlay()) return
    const target = event.target as HTMLElement
    // A menu that is drawn outside the panel (the slides' Export) has already closed with this key
    if (!event.currentTarget.contains(target)) return
    if (event.defaultPrevented && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
    onEscape?.()
  }

  return (
    <aside
      ref={ref}
      aria-label={state.shown ? t('artifacts.panel.label', { name: state.shown.name }) : t('artifacts.panel.labelEmpty')}
      data-testid="artifact-side-panel"
      tabIndex={-1}
      data-artifact-id={state.id}
      onKeyDown={onKeyDown}
      style={{ '--artifact-panel-width': `${width ?? ARTIFACT_PANEL_DEFAULT_WIDTH}px` } as React.CSSProperties}
      className={cn(
        'relative flex h-full w-[var(--artifact-panel-width)] min-w-0 shrink-0 flex-col border-l border-subtle bg-background outline-none',
        // A narrow chat page: a sheet over the transcript
        '@max-[899px]/chatpage:absolute @max-[899px]/chatpage:inset-y-0 @max-[899px]/chatpage:right-0 @max-[899px]/chatpage:z-20',
        '@max-[899px]/chatpage:w-[min(92%,var(--artifact-panel-width))] @max-[899px]/chatpage:shadow-modal-small',
      )}
    >
      <SidePaneEdge
        label={t('artifacts.panel.resize')}
        min={MIN_WIDTH}
        max={MAX_WIDTH}
        onResize={setWidth}
        onResized={keep}
        className="@max-[899px]/chatpage:hidden"
      />
      <ArtifactView
        key={state.id}
        artifactId={state.id}
        version={state.version}
        surface="panel"
        onClose={onClose}
        onShown={onShown}
        besideSessionId={sessionId}
      />
    </aside>
  )
})
