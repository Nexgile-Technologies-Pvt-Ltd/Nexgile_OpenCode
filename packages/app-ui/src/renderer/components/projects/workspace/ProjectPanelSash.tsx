/**
 * The handle on the left edge of a project's right panel (threads, a thread, Library…): drag it to
 * make the panel wider or narrower, double-click it to go back to the default width. The width is
 * kept on this device for every project, as the sidebar's is; the chat always keeps
 * `PROJECT_CHAT_MIN_WIDTH`. It looks like the split view's sash (`PanelResizeSash`).
 */

import * as React from 'react'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useResizeGradient } from '@/hooks/useResizeGradient'

const PANEL_WIDTH_KEY = 'nexgile.projectPanelWidth'
/** The panel's width while a thread's browser is open in it, kept apart from its usual width. */
export const BROWSER_PANEL_WIDTH_KEY = 'nexgile.projectPanelWidth.browser'
/** The narrowest the panel goes. */
export const PROJECT_PANEL_MIN_WIDTH = 340
/** What the chat beside it keeps at least. */
export const PROJECT_CHAT_MIN_WIDTH = 380
/**
 * A thread's pane with its browser open, the browser at the right of the thread's chat: room for
 * the browser's 360px and the thread's chat's 380px side by side (ChatPage stacks them below 720px).
 */
export const THREAD_BROWSER_PANEL_MIN_WIDTH = 760

/** The width a thread's pane takes with its browser open: most of the row, the chat keeping its least. */
export function browserPanelWidth(rowWidth: number): number {
  return Math.max(THREAD_BROWSER_PANEL_MIN_WIDTH, Math.min(Math.round(rowWidth * 0.72), rowWidth - PROJECT_CHAT_MIN_WIDTH))
}

function savedWidth(key: string): number | null {
  try {
    const value = Number(localStorage.getItem(key))
    return Number.isFinite(value) && value >= PROJECT_PANEL_MIN_WIDTH ? value : null
  } catch {
    return null
  }
}

/** Whether a row is too narrow for the chat and a panel beside each other (0: not measured yet). */
export const rowTooNarrow = (rowWidth: number): boolean => rowWidth > 0 && rowWidth < PROJECT_PANEL_MIN_WIDTH + PROJECT_CHAT_MIN_WIDTH

/** The panel's width the person dragged it to (null: the default), and its setter. */
export function useProjectPanelWidth(key: string = PANEL_WIDTH_KEY) {
  const [width, setWidth] = useState<number | null>(() => savedWidth(key))
  const keep = useCallback((next: number | null) => {
    setWidth(next)
    try {
      if (next === null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(Math.round(next)))
    } catch { /* the width is only a convenience */ }
  }, [key])
  return { width, setWidth, keep }
}

/** The width the panel may take beside the chat in a row this wide. */
export function clampPanelWidth(width: number, rowWidth: number): number {
  return Math.max(PROJECT_PANEL_MIN_WIDTH, Math.min(width, rowWidth - PROJECT_CHAT_MIN_WIDTH))
}

export function ProjectPanelSash({ panelRef, onResize, onResized, onReset }: {
  /** The panel it resizes (its parent row is what the width is measured against). */
  panelRef: React.RefObject<HTMLElement | null>
  /** While dragging: the new width. */
  onResize: (width: number) => void
  /** On release: the width to keep. */
  onResized: (width: number) => void
  /** Double-click: back to the default width. */
  onReset: () => void
}) {
  const { t } = useTranslation()
  const { ref, handlers, gradientStyle } = useResizeGradient()

  const start = useCallback((event: React.MouseEvent) => {
    const panel = panelRef.current
    const row = panel?.parentElement
    if (!panel || !row) return
    event.preventDefault()
    handlers.onMouseDown()
    const startX = event.clientX
    const startWidth = panel.getBoundingClientRect().width
    const rowWidth = row.getBoundingClientRect().width
    let width = startWidth
    const move = (e: MouseEvent) => {
      // The panel is on the right: dragging left widens it.
      width = clampPanelWidth(startWidth - (e.clientX - startX), rowWidth)
      onResize(width)
    }
    const up = () => {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      onResized(width)
    }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }, [panelRef, handlers, onResize, onResized])

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label={t('projectWorkspace.resizePanel')}
      title={t('projectWorkspace.resizePanel')}
      // Above the panel's own content (a thread's chat stacks its parts), across its whole 12px.
      className="absolute inset-y-0 -left-1.5 z-40 flex w-3 cursor-col-resize justify-center"
      onMouseDown={start}
      onMouseMove={handlers.onMouseMove}
      onMouseLeave={handlers.onMouseLeave}
      onDoubleClick={onReset}
      data-testid="project-panel-sash"
    >
      <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2" style={gradientStyle} />
    </div>
  )
}
