/**
 * The left edge of a pane docked beside the transcript (the plan, the browser), placed inside that
 * pane (absolute: the pane needs `relative`): drag it, or press ←/→ on it (Shift for bigger steps),
 * to make the pane wider or narrower; double-click it for the default width. It looks like a project
 * panel's sash (`ProjectPanelSash`): a thin line that follows the mouse. The width is kept on this
 * device, and the chat beside the pane always keeps `SIDE_PANE_CHAT_MIN_WIDTH`.
 */

import * as React from 'react'
import { cn } from '@/lib/utils'
import { useResizeGradient } from '@/hooks/useResizeGradient'

/** What the transcript beside a pane keeps at least while the pane is made wider. */
export const SIDE_PANE_CHAT_MIN_WIDTH = 380

/** A pane edge's place and grab area, as a project panel's sash: 12px across the pane's left border. */
export const SIDE_PANE_EDGE_CLASS = 'group absolute inset-y-0 -left-1.5 z-10 flex w-3 cursor-col-resize justify-center focus-visible:outline-none'

/**
 * A pane edge's line, as a project panel's sash draws it: `style` from `useResizeGradient` (shown
 * while the mouse is on the edge or drags it), and the whole line while it has the keyboard focus.
 */
export function SidePaneEdgeLine({ style }: { style: React.CSSProperties }) {
  return (
    <>
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2" style={style} />
      <div className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-foreground/35 opacity-0 group-focus-visible:opacity-100" />
    </>
  )
}

/** `width` within `min`…`max`, leaving the chat of a row `rowWidth` wide its least. */
export function clampSidePaneWidth(width: number, min: number, max: number, rowWidth: number): number {
  return Math.round(Math.max(min, Math.min(width, max, rowWidth - SIDE_PANE_CHAT_MIN_WIDTH)))
}

function readWidth(key: string, min: number, max: number): number | null {
  try {
    const value = Number(localStorage.getItem(key))
    return Number.isFinite(value) && value > 0 ? Math.min(max, Math.max(min, value)) : null
  } catch {
    return null // storage unavailable: the default width
  }
}

/** The width the person gave a pane (null: its default), and `keep` to set it and remember it. */
export function useSidePaneWidth(key: string, min: number, max: number) {
  const [width, setWidth] = React.useState(() => readWidth(key, min, max))
  const keep = React.useCallback((next: number | null) => {
    setWidth(next)
    try {
      if (next === null) localStorage.removeItem(key)
      else localStorage.setItem(key, String(Math.round(next)))
    } catch {
      // storage unavailable: the width lasts for this pane only
    }
  }, [key])
  return { width, setWidth, keep }
}

interface SidePaneEdgeProps {
  /** Its accessible name; it resizes the pane it is placed in, against the row holding that pane */
  label: string
  min: number
  max?: number
  /** While a drag is under way: the new width, not kept yet */
  onResize: (width: number) => void
  /** The width to keep (a drag ended, an arrow key), or null for the default (double-click) */
  onResized: (width: number | null) => void
  className?: string
}

export function SidePaneEdge({ label, min, max = Infinity, onResize, onResized, className }: SidePaneEdgeProps) {
  // Its own element finds the pane: a parent's ref is not attached yet when this layout effect runs
  const { ref: edgeRef, handlers, gradientStyle } = useResizeGradient()
  const paneOf = () => edgeRef.current?.parentElement ?? null
  // The pane's width and the most it may take now, for assistive tech
  const [now, setNow] = React.useState<{ width: number; max: number } | null>(null)
  React.useLayoutEffect(() => {
    const pane = edgeRef.current?.parentElement
    const row = pane?.parentElement
    if (!pane || !row) return
    const measure = () => {
      const rowWidth = row.getBoundingClientRect().width
      setNow({ width: Math.round(pane.getBoundingClientRect().width), max: clampSidePaneWidth(Infinity, min, max, rowWidth) })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(pane)
    observer.observe(row)
    return () => observer.disconnect()
  }, [min, max])

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    const pane = paneOf()
    const row = pane?.parentElement
    if (event.button !== 0 || !event.isPrimary || !pane || !row) return
    event.preventDefault()
    handlers.onMouseDown()
    const handle = event.currentTarget
    const pointerId = event.pointerId
    handle.setPointerCapture(pointerId)
    const startX = event.clientX
    const startWidth = pane.getBoundingClientRect().width
    const rowWidth = row.getBoundingClientRect().width
    let width: number | null = null
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      // The pane is on the right: dragging left makes it wider
      width = clampSidePaneWidth(startWidth + startX - e.clientX, min, max, rowWidth)
      onResize(width)
    }
    const end = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      handle.removeEventListener('pointermove', move)
      document.removeEventListener('lostpointercapture', end)
      document.body.style.userSelect = ''
      document.body.style.cursor = ''
      // A click that did not move keeps the width as it was (a default stays the default)
      if (width !== null) onResized(width)
    }
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    handle.addEventListener('pointermove', move)
    document.addEventListener('lostpointercapture', end)
  }

  const resizeByKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const pane = paneOf()
    const row = pane?.parentElement
    const step = event.shiftKey ? 48 : 16
    const delta = event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0
    if (!delta || !pane || !row) return
    event.preventDefault()
    onResized(clampSidePaneWidth(pane.getBoundingClientRect().width + delta, min, max, row.getBoundingClientRect().width))
  }

  return (
    <div
      ref={edgeRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={now?.max}
      aria-valuenow={now?.width}
      tabIndex={0}
      title={label}
      onPointerDown={start}
      onMouseMove={handlers.onMouseMove}
      onMouseLeave={handlers.onMouseLeave}
      onKeyDown={resizeByKey}
      onDoubleClick={() => onResized(null)}
      className={cn(SIDE_PANE_EDGE_CLASS, 'touch-none', className)}
    >
      <SidePaneEdgeLine style={gradientStyle} />
    </div>
  )
}
