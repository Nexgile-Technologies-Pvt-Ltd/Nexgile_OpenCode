/**
 * WhiteboardBoard: the editable board of a whiteboard artifact (Beta) (ART-50, #283).
 *
 * Pan (drag the background, or scroll) and zoom (Ctrl/⌘ + scroll, the zoom buttons, fit);
 * select (click, Shift+click, Shift+drag a box), drag, resize (the corner handle), add a sticky
 * or a shape, connect (drag from a node's ○ handle onto another node), edit text (double-click
 * or Enter), colour, delete, a minimap, and PNG/SVG export of the whole board. Edges are drawn
 * from the nodes' boxes on every frame, so they stay attached while nodes move.
 *
 * Keyboard: Tab moves between nodes (each node is a named button), Enter edits its text,
 * Delete removes the selection, arrows nudge it, Escape clears it.
 *
 * The board owns no storage: `onChange` gets each new content, and `onSaveVersion` gets the
 * board at most once per 10 s of editing (and when focus leaves it), saved by the host as the
 * person's version (ART-39 rules for conflicts).
 */

import { useArtifactExportGate } from '../export-gate'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Maximize, Minus, Plus, Shapes, StickyNote, Trash2, Workflow } from 'lucide-react'
import {
  autoLayout,
  createVersionDebouncer,
  initialWhiteboardView,
  drawnEdges,
  whiteboardBounds,
  WHITEBOARD_COLORS,
  WHITEBOARD_DEFAULT_SIZE,
  WHITEBOARD_FIT_MAX_SCALE,
  type WhiteboardColor,
  type WhiteboardContent,
  type WhiteboardNode,
} from '@nexgile/shared/artifact-types/whiteboard'
import { cn } from '../../../lib/utils'
import { TurnIconButton } from '../../chat/turn/TurnIconButton'
import { downloadBytes, svgToPng } from '../../canvas/canvas-export'
import { nodeFill, renderWhiteboardSvg, whiteboardFileStem, WHITEBOARD_PALETTES, type WhiteboardPalette } from './whiteboard-svg'

export const WHITEBOARD_SAVE_EVERY_MS = 10_000
const MIN_SCALE = 0.1
const MAX_SCALE = 4
const MINIMAP_W = 160
const MINIMAP_H = 100

export interface WhiteboardBoardProps {
  content: WhiteboardContent
  onChange?: (content: WhiteboardContent) => void
  /** The board after edits, at most once per 10 s of editing and when focus leaves the board */
  onSaveVersion?: (content: WhiteboardContent) => void
  label: string
  /** File name stem for exports */
  title?: string
  height?: number
  /** Fill the parent's height instead (the artifact viewer and side panel) */
  fill?: boolean
  theme?: 'light' | 'dark'
  /** Saves the board as a PDF (the host's print-to-PDF); no PDF button without it */
  onExportPdf?: (board: { svg: string; width: number; height: number; fileName: string }) => void
  /** The export formats offered (`png`, `svg`, `pdf`); all when left out (ART-37: an organisation may limit them). */
  exportFormats?: readonly string[]
  className?: string
}

interface View {
  scale: number
  x: number
  y: number
}

type Drag =
  | { kind: 'pan'; startX: number; startY: number; view: View }
  | { kind: 'move'; startX: number; startY: number; origin: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: 'resize'; id: string; startX: number; startY: number; w: number; h: number }
  | { kind: 'connect'; from: string; x: number; y: number }
  | { kind: 'marquee'; x0: number; y0: number; x: number; y: number }

let idCounter = 0
function newId(prefix: string, content: WhiteboardContent): string {
  const taken = new Set([...content.nodes.map((n) => n.id), ...content.edges.map((e) => e.id)])
  let id: string
  do id = `${prefix}-${Date.now().toString(36)}${(idCounter++).toString(36)}`
  while (taken.has(id))
  return id
}

export function WhiteboardBoard({ content, onChange, onSaveVersion, label, title = 'whiteboard', height = 560, fill = false, theme = 'light', onExportPdf, exportFormats, className }: WhiteboardBoardProps) {
  const offers = (format: string) => !exportFormats || exportFormats.includes(format)
  const { t } = useTranslation()
  const exportGate = useArtifactExportGate()
  const [exportError, setExportError] = React.useState<string | null>(null)
  const readOnly = !onChange
  const palette: WhiteboardPalette = WHITEBOARD_PALETTES[theme]
  const areaRef = React.useRef<HTMLDivElement>(null)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [view, setView] = React.useState<View>({ scale: 1, x: 40, y: 40 })
  const [selected, setSelected] = React.useState<Set<string>>(new Set())
  const [editing, setEditing] = React.useState<string | null>(null)
  const [drag, setDrag] = React.useState<Drag | null>(null)
  const [size, setSize] = React.useState({ w: 800, h: height })
  const latest = React.useRef(content)
  latest.current = content

  const saver = React.useMemo(
    () => createVersionDebouncer<WhiteboardContent>({ wait: WHITEBOARD_SAVE_EVERY_MS, save: (c) => onSaveVersion?.(c) }),
    [onSaveVersion],
  )
  React.useEffect(() => {
    // The page is hidden or closed: what waits for its ten seconds is saved now
    const onHide = () => { if (document.visibilityState === 'hidden') saver.flush() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', saver.flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', saver.flush)
      saver.flush()
    }
  }, [saver])

  const change = React.useCallback(
    (next: WhiteboardContent) => {
      if (!onChange) return
      onChange(next)
      saver.edit(next)
    },
    [onChange, saver],
  )

  React.useEffect(() => {
    const el = areaRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const toBoard = (clientX: number, clientY: number) => {
    const rect = areaRef.current!.getBoundingClientRect()
    return { x: (clientX - rect.left - view.x) / view.scale, y: (clientY - rect.top - view.y) / view.scale }
  }

  const fit = React.useCallback(() => {
    const b = whiteboardBounds(latest.current, 40)
    const scale = Math.min(WHITEBOARD_FIT_MAX_SCALE, Math.max(MIN_SCALE, Math.min(size.w / b.w, size.h / b.h)))
    setView({ scale, x: (size.w - b.w * scale) / 2 - b.x * scale, y: (size.h - b.h * scale) / 2 - b.y * scale })
  }, [size])

  // Placed once the area has its size, and again when it changes size (a panel widened, the viewer
  // maximised, a phone turned) until the person pans, zooms or fits: then their view is kept.
  const moved = React.useRef(false)
  const fitted = React.useRef(false)
  const moveView = React.useCallback((next: React.SetStateAction<View>) => {
    moved.current = true
    fitted.current = false
    setView(next)
  }, [])
  // The first view: the whole board while it reads, else its top-left at a readable scale. After
  // Fit, a resize fits again.
  React.useEffect(() => {
    if (moved.current || size.w <= 0) return
    if (fitted.current) fit()
    else setView(initialWhiteboardView(whiteboardBounds(latest.current, 40), size))
  }, [size, fit])
  const fitAgain = React.useCallback(() => {
    moved.current = false
    fitted.current = true
    fit()
  }, [fit])

  const zoomAt = (factor: number, cx = size.w / 2, cy = size.h / 2) => {
    moveView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor))
      const r = scale / v.scale
      return { scale, x: cx - r * (cx - v.x), y: cy - r * (cy - v.y) }
    })
  }

  // ── Edits ─────────────────────────────────────────────────────────────────

  const edges = React.useMemo(() => drawnEdges(content), [content])
  const nodeById = React.useMemo(() => new Map(content.nodes.map((n) => [n.id, n])), [content.nodes])

  const addNode = (kind: 'sticky' | 'shape') => {
    const { w, h } = WHITEBOARD_DEFAULT_SIZE[kind]
    const center = toBoard(areaRef.current!.getBoundingClientRect().left + size.w / 2, areaRef.current!.getBoundingClientRect().top + size.h / 2)
    // The middle of the view, or the nearest free place around it (frames may hold it).
    const taken = content.nodes.filter((n) => n.kind !== 'frame')
    const free = (x: number, y: number) => !taken.some((n) => x < n.x + n.w + 8 && n.x < x + w + 8 && y < n.y + n.h + 8 && n.y < y + h + 8)
    let x = center.x - w / 2
    let y = center.y - h / 2
    search: for (let ring = 1; ring <= 12 && !free(x, y); ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]] as const) {
          const cx = center.x - w / 2 + dx * 48
          const cy = center.y - h / 2 + dy * 48
          if (free(cx, cy)) {
            x = cx
            y = cy
            break search
          }
        }
      }
    }
    const node: WhiteboardNode = {
      id: newId(kind, content),
      kind,
      x: Math.round(x),
      y: Math.round(y),
      w,
      h,
      text: '',
      ...(kind === 'sticky' ? { color: 'yellow' as const } : {}),
    }
    change({ ...content, nodes: [...content.nodes, node] })
    setSelected(new Set([node.id]))
    setEditing(node.id)
  }

  const removeSelected = () => {
    if (selected.size === 0) return
    change({
      ...content,
      nodes: content.nodes.filter((n) => !selected.has(n.id)).map((n) => (n.frame && selected.has(n.frame) ? { ...n, frame: undefined } : n)),
      edges: content.edges.filter((e) => !selected.has(e.id) && !selected.has(e.from) && !selected.has(e.to)),
    })
    setSelected(new Set())
  }

  const setColor = (color: WhiteboardColor) => {
    change({ ...content, nodes: content.nodes.map((n) => (selected.has(n.id) && n.kind !== 'text' ? { ...n, color } : n)) })
  }

  const setText = (id: string, text: string) => {
    change({ ...content, nodes: content.nodes.map((n) => (n.id === id ? { ...n, text } : n)) })
  }

  const nudge = (dx: number, dy: number) => {
    const moving = withFrameMembers(selected)
    change({ ...content, nodes: content.nodes.map((n) => (moving.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) })
  }

  /** The selection plus the nodes of selected frames, which move with them. */
  const withFrameMembers = (ids: Set<string>) => {
    const out = new Set(ids)
    for (const n of content.nodes) if (n.frame && ids.has(n.frame)) out.add(n.id)
    return out
  }

  // ── Pointer ───────────────────────────────────────────────────────────────

  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    if (editing) setEditing(null)
    if (e.shiftKey && !readOnly) {
      const p = toBoard(e.clientX, e.clientY)
      setDrag({ kind: 'marquee', x0: p.x, y0: p.y, x: p.x, y: p.y })
    } else {
      setSelected(new Set())
      setDrag({ kind: 'pan', startX: e.clientX, startY: e.clientY, view })
    }
  }

  const onNodePointerDown = (e: React.PointerEvent, node: WhiteboardNode) => {
    if (e.button !== 0 || editing === node.id) return
    e.stopPropagation()
    areaRef.current?.setPointerCapture(e.pointerId)
    let next = selected
    if (e.shiftKey) {
      next = new Set(selected)
      if (next.has(node.id)) next.delete(node.id)
      else next.add(node.id)
    } else if (!selected.has(node.id)) next = new Set([node.id])
    setSelected(next)
    if (readOnly) return
    const moving = withFrameMembers(next)
    setDrag({
      kind: 'move',
      startX: e.clientX,
      startY: e.clientY,
      origin: new Map(content.nodes.filter((n) => moving.has(n.id)).map((n) => [n.id, { x: n.x, y: n.y }])),
      moved: false,
    })
  }

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag) return
    if (drag.kind === 'pan') {
      moveView({ ...drag.view, x: drag.view.x + e.clientX - drag.startX, y: drag.view.y + e.clientY - drag.startY })
    } else if (drag.kind === 'move') {
      const dx = (e.clientX - drag.startX) / view.scale
      const dy = (e.clientY - drag.startY) / view.scale
      if (!drag.moved && Math.hypot(dx, dy) < 2) return
      if (!drag.moved) setDrag({ ...drag, moved: true })
      change({
        ...latest.current,
        nodes: latest.current.nodes.map((n) => {
          const o = drag.origin.get(n.id)
          return o ? { ...n, x: Math.round(o.x + dx), y: Math.round(o.y + dy) } : n
        }),
      })
    } else if (drag.kind === 'resize') {
      const dx = (e.clientX - drag.startX) / view.scale
      const dy = (e.clientY - drag.startY) / view.scale
      change({
        ...latest.current,
        nodes: latest.current.nodes.map((n) => (n.id === drag.id ? { ...n, w: Math.max(40, Math.round(drag.w + dx)), h: Math.max(32, Math.round(drag.h + dy)) } : n)),
      })
    } else {
      const p = toBoard(e.clientX, e.clientY)
      setDrag({ ...drag, x: p.x, y: p.y })
    }
  }

  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag) return
    if (drag.kind === 'connect') {
      const p = toBoard(e.clientX, e.clientY)
      const target = [...content.nodes].reverse().find((n) => n.id !== drag.from && n.kind !== 'frame' && p.x >= n.x && p.x <= n.x + n.w && p.y >= n.y && p.y <= n.y + n.h)
      if (target && !content.edges.some((ed) => ed.from === drag.from && ed.to === target.id)) {
        change({ ...content, edges: [...content.edges, { id: newId('edge', content), from: drag.from, to: target.id }] })
      }
    } else if (drag.kind === 'marquee') {
      const x0 = Math.min(drag.x0, drag.x)
      const y0 = Math.min(drag.y0, drag.y)
      const x1 = Math.max(drag.x0, drag.x)
      const y1 = Math.max(drag.y0, drag.y)
      setSelected(new Set(content.nodes.filter((n) => n.x >= x0 && n.y >= y0 && n.x + n.w <= x1 && n.y + n.h <= y1).map((n) => n.id)))
    }
    setDrag(null)
  }

  const onWheel = (e: React.WheelEvent) => {
    const rect = areaRef.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.002), e.clientX - rect.left, e.clientY - rect.top)
    else moveView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────

  const onNodeKeyDown = (e: React.KeyboardEvent, node: WhiteboardNode) => {
    if (editing) return
    if (e.key === 'Enter' && !readOnly) {
      e.preventDefault()
      setSelected(new Set([node.id]))
      setEditing(node.id)
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
      e.preventDefault()
      removeSelected()
    } else if (e.key === 'Escape') {
      setSelected(new Set())
    } else if (e.key.startsWith('Arrow') && !readOnly && selected.size > 0) {
      e.preventDefault()
      const step = e.shiftKey ? 32 : 8
      nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0)
    }
  }

  const onNodeFocus = (node: WhiteboardNode) => {
    if (!selected.has(node.id) || selected.size > 1) setSelected(new Set([node.id]))
    // Keep the focused node in view.
    const left = node.x * view.scale + view.x
    const top = node.y * view.scale + view.y
    if (left < 0 || top < 0 || left + node.w * view.scale > size.w || top + node.h * view.scale > size.h) {
      moveView((v) => ({ ...v, x: size.w / 2 - (node.x + node.w / 2) * v.scale, y: size.h / 2 - (node.y + node.h / 2) * v.scale }))
    }
  }

  const onBlurWithin = (e: React.FocusEvent) => {
    if (rootRef.current && e.relatedTarget instanceof Node && rootRef.current.contains(e.relatedTarget)) return
    saver.flush()
  }

  // ── Export ────────────────────────────────────────────────────────────────

  const exportBoard = async (format: 'png' | 'svg' | 'pdf') => {
    // ART-36: inside an artifact, its secret check runs first; a refusal is shown, nothing saved
    try {
      await exportGate()
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err))
      return
    }
    setExportError(null)
    const { svg, width, height: h } = renderWhiteboardSvg(content, palette)
    const stem = whiteboardFileStem(title)
    if (format === 'svg') downloadBytes(svg, `${stem}.svg`, 'image/svg+xml')
    else if (format === 'pdf') onExportPdf?.({ svg, width, height: h, fileName: `${stem}.pdf` })
    else downloadBytes(await svgToPng(svg, width, h, 2), `${stem}.png`, 'image/png')
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const frames = content.nodes.filter((n) => n.kind === 'frame')
  const others = content.nodes.filter((n) => n.kind !== 'frame')
  const single = selected.size === 1 ? nodeById.get([...selected][0]!) : undefined
  const bounds = whiteboardBounds(content, 40)
  const miniScale = Math.min(MINIMAP_W / bounds.w, MINIMAP_H / bounds.h)
  const viewport = { x: -view.x / view.scale, y: -view.y / view.scale, w: size.w / view.scale, h: size.h / view.scale }
  // The view's outline on the overview, kept inside it when the view shows more than the board.
  const miniView = (() => {
    const x0 = Math.max(0, (viewport.x - bounds.x) * miniScale)
    const y0 = Math.max(0, (viewport.y - bounds.y) * miniScale)
    const x1 = Math.min(MINIMAP_W - 1, (viewport.x + viewport.w - bounds.x) * miniScale)
    const y1 = Math.min(MINIMAP_H - 1, (viewport.y + viewport.h - bounds.y) * miniScale)
    return { x: x0 + 0.75, y: y0 + 0.75, w: Math.max(2, x1 - x0 - 1.5), h: Math.max(2, y1 - y0 - 1.5) }
  })()

  const renderNode = (node: WhiteboardNode) => {
    const isSelected = selected.has(node.id)
    const frame = node.kind === 'frame'
    const kindLabel = t(`whiteboard.kind.${node.kind}`)
    return (
      <div
        key={node.id}
        role="button"
        tabIndex={0}
        aria-label={node.text ? `${kindLabel}: ${node.text}` : kindLabel}
        aria-pressed={isSelected}
        data-wb-node={node.id}
        data-wb-kind={node.kind}
        className={cn(
          'absolute outline-none',
          frame ? 'rounded-xl border' : node.kind === 'sticky' ? 'rounded shadow-minimal' : node.kind === 'shape' ? 'border-[1.5px]' : '',
          node.kind === 'shape' && (node.shape === 'ellipse' ? 'rounded-[50%]' : node.shape === 'rect' ? '' : 'rounded-xl'),
          isSelected && 'ring-2 ring-accent ring-offset-1',
          'focus-visible:ring-2 focus-visible:ring-accent',
        )}
        style={{
          left: node.x,
          top: node.y,
          width: node.w,
          height: node.h,
          background: node.kind === 'text' ? 'transparent' : nodeFill(node, palette),
          borderColor: frame ? palette.frameStroke : palette.shapeStroke,
          color: palette.text,
          clipPath: node.kind === 'shape' && node.shape === 'diamond' ? 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)' : undefined,
        }}
        onPointerDown={(e) => onNodePointerDown(e, node)}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (!readOnly) setEditing(node.id)
        }}
        onKeyDown={(e) => onNodeKeyDown(e, node)}
        onFocus={() => onNodeFocus(node)}
      >
        {editing === node.id ? (
          <textarea
            autoFocus
            aria-label={t('whiteboard.editText')}
            data-wb-editor=""
            className="h-full w-full resize-none bg-transparent p-2.5 text-[0.9375rem] leading-snug outline-none"
            style={{ color: palette.text }}
            defaultValue={node.text}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault()
                setText(node.id, e.currentTarget.value)
                setEditing(null)
                ;(e.currentTarget.parentElement as HTMLElement | null)?.focus()
              }
            }}
            onBlur={(e) => {
              if (e.currentTarget.value !== node.text) setText(node.id, e.currentTarget.value)
              setEditing(null)
            }}
          />
        ) : (
          <div
            className={cn(
              'pointer-events-none h-full w-full overflow-hidden whitespace-pre-wrap [overflow-wrap:anywhere] leading-snug',
              frame ? 'px-3 py-2 text-[1rem] font-semibold' : node.kind === 'shape' ? 'flex items-center justify-center p-2.5 text-center text-[0.9375rem]' : node.kind === 'text' ? 'p-2.5 text-[1.125rem]' : 'p-2.5 text-[0.9375rem]',
            )}
          >
            {node.text}
          </div>
        )}
        {isSelected && !readOnly && selected.size === 1 && editing !== node.id && (
          <>
            {node.kind !== 'frame' && (
              <span
                role="presentation"
                title={t('whiteboard.connect')}
                data-wb-connect={node.id}
                className="absolute -right-3 top-1/2 size-4 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-accent bg-background"
                onPointerDown={(e) => {
                  e.stopPropagation()
                  areaRef.current?.setPointerCapture(e.pointerId)
                  const p = toBoard(e.clientX, e.clientY)
                  setDrag({ kind: 'connect', from: node.id, x: p.x, y: p.y })
                }}
              />
            )}
            <span
              role="presentation"
              title={t('whiteboard.resize')}
              data-wb-resize={node.id}
              className="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-accent bg-background"
              onPointerDown={(e) => {
                e.stopPropagation()
                areaRef.current?.setPointerCapture(e.pointerId)
                setDrag({ kind: 'resize', id: node.id, startX: e.clientX, startY: e.clientY, w: node.w, h: node.h })
              }}
            />
          </>
        )}
      </div>
    )
  }

  const connectFrom = drag?.kind === 'connect' ? nodeById.get(drag.from) : undefined

  return (
    <div
      ref={rootRef}
      className={cn('flex flex-col overflow-hidden rounded-md border border-subtle', fill && 'h-full', className)}
      style={{ background: palette.background }}
      onBlur={onBlurWithin}
      data-whiteboard=""
    >
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-b border-subtle bg-background px-2">
        <span className="rounded-full bg-accent/15 px-2 py-0.5 text-[0.6875rem] font-medium text-accent" data-wb-beta="">
          {t('whiteboard.beta')}
        </span>
        <span className="hidden truncate text-[0.75rem] text-tertiary sm:inline">{t('whiteboard.betaNotice')}</span>
        <span className="flex-1" />
        {!readOnly && (
          <>
            <TurnIconButton aria-label={t('whiteboard.addSticky')} tooltip icon={<StickyNote />} onClick={() => addNode('sticky')} />
            <TurnIconButton aria-label={t('whiteboard.addShape')} tooltip icon={<Shapes />} onClick={() => addNode('shape')} />
            <TurnIconButton aria-label={t('whiteboard.tidy')} tooltip icon={<Workflow />} onClick={() => change(autoLayout(content, 'LR'))} />
            {selected.size > 0 && (
              <>
                <div role="group" aria-label={t('whiteboard.color')} className="flex items-center gap-0.5 px-1">
                  {WHITEBOARD_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={t(`whiteboard.colors.${c}`)}
                      className={cn('size-4 rounded-full border border-subtle', single?.color === c && 'ring-2 ring-accent')}
                      style={{ background: palette.sticky[c] }}
                      onClick={() => setColor(c)}
                    />
                  ))}
                </div>
                <TurnIconButton aria-label={t('whiteboard.delete')} tooltip icon={<Trash2 />} onClick={removeSelected} />
              </>
            )}
          </>
        )}
        <TurnIconButton aria-label={t('whiteboard.zoomOut')} tooltip icon={<Minus />} onClick={() => zoomAt(1 / 1.25)} />
        <span className="w-10 text-center text-[0.6875rem] tabular-nums text-tertiary">{Math.round(view.scale * 100)}%</span>
        <TurnIconButton aria-label={t('whiteboard.zoomIn')} tooltip icon={<Plus />} onClick={() => zoomAt(1.25)} />
        <TurnIconButton aria-label={t('whiteboard.zoomToFit')} tooltip icon={<Maximize />} onClick={fitAgain} />
        {offers('png') && <TurnIconButton aria-label={t('whiteboard.exportPng')} tooltip icon={<Download />} onClick={() => void exportBoard('png')} />}
        {offers('svg') && (
          <button type="button" className="h-6 rounded-sm px-1.5 text-[0.6875rem] text-secondary hover:bg-fill-hover" onClick={() => void exportBoard('svg')}>
            {t('whiteboard.exportSvg')}
          </button>
        )}
        {onExportPdf && offers('pdf') && (
          <button type="button" className="h-6 rounded-sm px-1.5 text-[0.6875rem] text-secondary hover:bg-fill-hover" onClick={() => void exportBoard('pdf')}>
            {t('whiteboard.exportPdf')}
          </button>
        )}
        {exportError && (
          <span role="alert" className="max-w-64 truncate text-[0.6875rem] text-destructive" title={exportError} data-testid="whiteboard-export-error">
            {exportError}
          </span>
        )}
      </div>

      <div
        ref={areaRef}
        role="application"
        aria-label={label}
        aria-roledescription={t('whiteboard.roleDescription')}
        className={cn('relative overflow-hidden', fill && 'min-h-0 flex-1')}
        style={{ height: fill ? undefined : height, cursor: drag?.kind === 'pan' ? 'grabbing' : 'default', touchAction: 'none' }}
        // The view is placed by pan and zoom; Tab to a node outside it must not scroll the area
        onScroll={(e) => {
          e.currentTarget.scrollTop = 0
          e.currentTarget.scrollLeft = 0
        }}
        onPointerDown={onBackgroundPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        data-testid="whiteboard-area"
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
          {frames.map(renderNode)}
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden>
            <defs>
              <marker id="wb-live-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M0 0L10 5L0 10z" fill={palette.line} />
              </marker>
            </defs>
            {edges.map(({ edge, points }) => (
              <g key={edge.id} data-wb-edge={edge.id} data-wb-from={edge.from} data-wb-to={edge.to}>
                <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke={palette.line} strokeWidth={2} markerEnd="url(#wb-live-arrow)" />
              </g>
            ))}
            {connectFrom && drag?.kind === 'connect' && (
              <line x1={connectFrom.x + connectFrom.w} y1={connectFrom.y + connectFrom.h / 2} x2={drag.x} y2={drag.y} stroke={palette.line} strokeWidth={2} strokeDasharray="6 4" />
            )}
            {drag?.kind === 'marquee' && (
              <rect x={Math.min(drag.x0, drag.x)} y={Math.min(drag.y0, drag.y)} width={Math.abs(drag.x - drag.x0)} height={Math.abs(drag.y - drag.y0)} fill="none" stroke={palette.line} strokeDasharray="4 4" />
            )}
          </svg>
          {others.map(renderNode)}
          {/* Over the boxes: a label that finds no free place on its line can still be read */}
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden>
            {edges.map(({ edge, label: at }) => at && (
              <text key={edge.id} data-wb-label={edge.id} x={at.x} y={at.y} textAnchor="middle" fontSize={13} fill={palette.muted} paintOrder="stroke" stroke={palette.background} strokeWidth={4}>
                {edge.label}
              </text>
            ))}
          </svg>
        </div>

        {content.nodes.length > 0 && (
          <svg
            className="absolute bottom-2 right-2 rounded-sm border border-subtle bg-background/90"
            width={MINIMAP_W}
            height={MINIMAP_H}
            role="img"
            aria-label={t('whiteboard.minimap')}
            data-wb-minimap=""
            onPointerDown={(e) => {
              e.stopPropagation()
              const rect = e.currentTarget.getBoundingClientRect()
              const bx = bounds.x + (e.clientX - rect.left) / miniScale
              const by = bounds.y + (e.clientY - rect.top) / miniScale
              moveView((v) => ({ ...v, x: size.w / 2 - bx * v.scale, y: size.h / 2 - by * v.scale }))
            }}
          >
            {content.nodes.map((n) => (
              <rect
                key={n.id}
                x={(n.x - bounds.x) * miniScale}
                y={(n.y - bounds.y) * miniScale}
                width={Math.max(1, n.w * miniScale)}
                height={Math.max(1, n.h * miniScale)}
                fill={n.kind === 'frame' ? 'none' : nodeFill(n, palette) === 'none' ? palette.muted : nodeFill(n, palette)}
                stroke={n.kind === 'frame' ? palette.frameStroke : n.kind === 'shape' ? palette.shapeStroke : 'none'}
              />
            ))}
            <rect
              x={miniView.x}
              y={miniView.y}
              width={miniView.w}
              height={miniView.h}
              fill="none"
              stroke="currentColor"
              className="text-accent"
              strokeWidth={1.5}
            />
          </svg>
        )}
      </div>
    </div>
  )
}
