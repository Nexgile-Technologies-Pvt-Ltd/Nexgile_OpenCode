/**
 * Views for slide decks and design canvases: the frame image, the export menu, the presenter,
 * the fullscreen slide viewer (with speaker notes) and the pan/zoom design canvas.
 */

import { useArtifactExportGate } from '../artifacts/export-gate'
import * as React from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Download, FileText, LayoutTemplate, Play, Presentation, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '../ui/StyledDropdown'
import { PreviewOverlay } from '../overlay/PreviewOverlay'
import { ItemNavigator } from '../overlay/ItemNavigator'
import { ZoomControls } from '../overlay/ZoomControls'
import { RICH_BLOCK_DEFAULTS } from '../overlay/rich-block-interaction-spec'
import { useRichBlockInteractions } from '../overlay/useRichBlockInteractions'
import type { CanvasFrame, CompiledCanvas } from './canvas-spec'
import { renderFrameSvg, svgDataUrl } from './canvas-svg'
import { canvasFontsReady, loadCanvasFonts } from './canvas-fonts'
import { exportCanvasPdf, exportCanvasPptx, exportFramePng, exportFrameSvg, frameLabel, renderOptions } from './canvas-export'
import { usePlatform } from '../../context/PlatformContext'
import { SlidesArtifactRenderer } from './SlidesArtifactRenderer'

export interface CanvasViewProps {
  canvas: CompiledCanvas
  images: ReadonlyMap<string, string>
}

// ── Frame image ──────────────────────────────────────────────────────────────

/** Reads the canvas's kit fonts (once per app); true once they are in, so frames are drawn again with them. */
export function useCanvasFonts(canvas: CompiledCanvas): boolean {
  const [ready, setReady] = React.useState(() => canvasFontsReady(canvas))
  React.useEffect(() => {
    if (canvasFontsReady(canvas)) {
      setReady(true)
      return
    }
    let live = true
    void loadCanvasFonts(canvas).then(() => {
      if (live) setReady(canvasFontsReady(canvas))
    })
    return () => {
      live = false
    }
  }, [canvas])
  return ready
}

export interface CanvasFrameImageProps extends CanvasViewProps {
  frame: CanvasFrame
  className?: string
  style?: React.CSSProperties
  alt?: string
}

/**
 * One frame drawn as an <img> of its SVG: crisp at any size, and nothing in the spec can run code
 * or reach the network from an image.
 */
export const CanvasFrameImage = React.memo(function CanvasFrameImage({ canvas, images, frame, className, style, alt }: CanvasFrameImageProps) {
  const { t } = useTranslation()
  const fonts = useCanvasFonts(canvas)
  const src = React.useMemo(
    () => svgDataUrl(renderFrameSvg(frame, renderOptions(canvas, images, t('canvas.imageMissing')))),
    // `fonts` changes once the canvas's kit fonts are read, so the frame is drawn again with them
    [canvas, frame, images, t, fonts],
  )
  return (
    <img
      src={src}
      alt={alt ?? frame.name}
      draggable={false}
      className={cn('block select-none', className)}
      style={{ aspectRatio: `${frame.width} / ${frame.height}`, ...style }}
    />
  )
})

// ── Export menu ──────────────────────────────────────────────────────────────

export interface CanvasExportMenuProps extends CanvasViewProps {
  /** Frame exported by the PNG/SVG items */
  frameIndex: number
  /** Trigger look: the transcript's 24px header button, or the overlay's 28px one */
  variant?: 'block' | 'overlay'
  /** PNG scale: 2 (sharper, the chat's default) or 1 (the frame's own pixel size, design artifacts) */
  pngScale?: number
  /** Optional trigger styling for a host toolbar. */
  triggerClassName?: string
}

export function CanvasExportMenu({ canvas, images, frameIndex, variant = 'block', pngScale = 2, triggerClassName }: CanvasExportMenuProps) {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const slides = canvas.kind === 'slides'
  const { onSavePdf, onNotifyError } = usePlatform()
  // ART-36: inside an artifact, its secret check runs before any file is saved
  const gate = useArtifactExportGate()

  const run = React.useCallback(async (task: () => Promise<void> | void) => {
    setBusy(true)
    setError(null)
    try {
      await gate()
      await task()
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error('[canvas] export failed:', err)
      const sentence = t('canvas.exportFailed', { message })
      setError(sentence)
      onNotifyError?.(sentence)
    } finally {
      setBusy(false)
    }
  }, [t, gate, onNotifyError])

  const label = error ?? (busy ? t('canvas.exporting') : t('canvas.export'))
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={t('canvas.export')}
          title={label}
          disabled={busy}
          className={cn(
            'motion-press inline-flex items-center justify-center rounded-sm text-tertiary hover:bg-fill-hover hover:text-foreground active:bg-fill-pressed data-[state=open]:bg-fill-hover data-[state=open]:text-foreground disabled:opacity-50',
            variant === 'block' ? 'size-6 in-data-compact:size-9 [&_svg]:size-3.5' : 'size-control rounded-md bg-background shadow-minimal [&_svg]:size-4',
            error && 'text-destructive',
            triggerClassName,
          )}
        >
          <Download aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" sideOffset={6} style={{ zIndex: 'var(--z-floating-menu, 400)' }}>
        <StyledDropdownMenuItem onSelect={() => run(() => exportCanvasPptx(canvas, images))}>
          <Presentation />
          {t('canvas.downloadPptx')}
        </StyledDropdownMenuItem>
        {onSavePdf && (
          <StyledDropdownMenuItem onSelect={() => run(() => exportCanvasPdf(canvas, onSavePdf, images))}>
            <FileText />
            {t('canvas.downloadPdf')}
          </StyledDropdownMenuItem>
        )}
        <StyledDropdownMenuItem onSelect={() => run(() => exportFramePng(canvas, frameIndex, images, pngScale))}>
          <Download />
          {slides ? t('canvas.downloadSlidePng') : t('canvas.downloadFramePng')}
        </StyledDropdownMenuItem>
        <StyledDropdownMenuItem onSelect={() => run(() => exportFrameSvg(canvas, frameIndex, images))}>
          <Download />
          {slides ? t('canvas.downloadSlideSvg') : t('canvas.downloadFrameSvg')}
        </StyledDropdownMenuItem>
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

// ── Slide navigation keys ────────────────────────────────────────────────────

/** Arrow/Page/Home/End navigation shared by the slide viewer and the presenter. */
export function useSlideKeys(enabled: boolean, count: number, setIndex: React.Dispatch<React.SetStateAction<number>>, includeSpace: boolean) {
  React.useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const next = ['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key) || (includeSpace && (e.key === ' ' || e.key === 'Enter'))
      const prev = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key) || (includeSpace && e.key === 'Backspace')
      if (next) setIndex(i => Math.min(count - 1, i + 1))
      else if (prev) setIndex(i => Math.max(0, i - 1))
      else if (e.key === 'Home') setIndex(0)
      else if (e.key === 'End') setIndex(count - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, count, setIndex, includeSpace])
}

// ── Presenter ────────────────────────────────────────────────────────────────

export interface SlidePresenterProps extends CanvasViewProps {
  open: boolean
  startIndex: number
  /** Called with the slide the presentation ended on */
  onClose: (index: number) => void
}

/** Full-window presentation: one slide at a time on black, keyboard and click to advance. */
export function SlidePresenter({ canvas, images, open, startIndex, onClose }: SlidePresenterProps) {
  const { t } = useTranslation()
  const [index, setIndex] = React.useState(startIndex)
  const count = canvas.frames.length
  const indexRef = React.useRef(index)
  indexRef.current = index

  React.useEffect(() => { if (open) setIndex(Math.min(startIndex, count - 1)) }, [open, startIndex, count])
  useSlideKeys(open, count, setIndex, true)

  // Ask for real fullscreen while presenting (best effort: the app window or the browser).
  React.useEffect(() => {
    if (!open) return
    const el = document.documentElement
    if (!document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {})
    return () => {
      if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {})
    }
  }, [open])

  const frame = canvas.frames[index]
  if (!frame) return null
  const close = () => onClose(indexRef.current)

  return (
    <Dialog.Root open={open} onOpenChange={o => { if (!o) close() }}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          className="group/presenter fixed inset-0 flex items-center justify-center outline-none"
          // A presentation stage is black in every app theme.
          style={{ zIndex: 'calc(var(--z-fullscreen, 350) + 20)', background: '#000', color: '#fff' }}
          data-testid="slide-presenter"
        >
          <Dialog.Title className="sr-only">{t('canvas.presentingTitle', { title: canvas.title })}</Dialog.Title>
          <button
            type="button"
            aria-label={t('overlay.nextItem')}
            className="flex h-full w-full cursor-pointer items-center justify-center p-0 outline-none"
            onClick={() => setIndex(i => Math.min(count - 1, i + 1))}
          >
            <CanvasFrameImage
              canvas={canvas}
              images={images}
              frame={frame}
              className="max-h-full max-w-full"
              style={{ width: `min(100vw, calc(100vh * ${frame.width / frame.height}))`, height: 'auto' }}
            />
          </button>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 p-4 opacity-0 transition-opacity group-hover/presenter:opacity-100 group-focus-within/presenter:opacity-100">
            <div className="pointer-events-auto flex items-center gap-1">
              <PresenterButton label={t('overlay.previousItem')} onClick={() => setIndex(i => Math.max(0, i - 1))} disabled={index === 0}><ChevronLeft /></PresenterButton>
              <PresenterButton label={t('overlay.nextItem')} onClick={() => setIndex(i => Math.min(count - 1, i + 1))} disabled={index === count - 1}><ChevronRight /></PresenterButton>
            </div>
            {/* Announced on every change: the position, and the slide's title for screen readers */}
            <span role="status" aria-live="polite" aria-atomic="true" className="text-label tabular-nums" data-testid="presenter-position">
              {t('canvas.slidePosition', { current: index + 1, total: count })}
              <span className="sr-only">{`: ${frame.name}`}</span>
            </span>
            <div className="pointer-events-auto">
              <PresenterButton label={t('canvas.exitPresentation')} onClick={close}><X /></PresenterButton>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function PresenterButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={e => { e.stopPropagation(); onClick() }}
      className="inline-flex size-9 items-center justify-center rounded-md opacity-90 hover:opacity-100 disabled:opacity-30 [&_svg]:size-5"
      style={{ background: 'rgba(255,255,255,0.14)', color: '#fff' }}
    >
      {children}
    </button>
  )
}

// ── Fullscreen slide viewer ──────────────────────────────────────────────────

export interface SlidesOverlayProps extends CanvasViewProps {
  isOpen: boolean
  onClose: () => void
  index: number
  onIndexChange: (index: number) => void
  onPresent: () => void
}

/** The deck in a fullscreen overlay: the slides viewer (filmstrip, slide, notes, Present, Export). */
export function SlidesOverlay({ canvas, images, isOpen, onClose, index, onIndexChange, onPresent }: SlidesOverlayProps) {
  const { t } = useTranslation()
  const frames = canvas.frames
  const items = React.useMemo(() => frames.map((f, i) => ({ label: frameLabel(canvas, f, i) })), [canvas, frames])

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      typeBadge={{ icon: Presentation, label: t('canvas.slides'), variant: 'orange' }}
      title={canvas.title}
      subtitle={t('canvas.slidePosition', { current: Math.min(index, frames.length - 1) + 1, total: frames.length })}
      headerActions={<ItemNavigator items={items} activeIndex={index} onSelect={onIndexChange} size="md" />}
    >
      <div className="px-6 pb-6">
        <SlidesArtifactRenderer
          canvas={canvas}
          images={images}
          index={index}
          onIndexChange={onIndexChange}
          onPresent={onPresent}
          keyboard={isOpen ? 'window' : 'none'}
          slideMaxHeight="70vh"
        />
      </div>
    </PreviewOverlay>
  )
}

// ── Design canvas ────────────────────────────────────────────────────────────

const FRAME_GAP = 96
const LABEL_SPACE = 36

/** A frame that can be pressed, on a canvas that is made smaller as a whole; its lines are `frameLines`. */
export const FRAME_BUTTON = 'block p-0 shadow-minimal outline-none focus-visible:outline-solid focus-visible:outline-accent'

/** The lines around such a frame, as wide at each size of the canvas: on its edge when it is chosen, and outside of that while it has the focus. */
export const frameLines = (scale: number, isChosen: boolean): React.CSSProperties => ({
  outlineWidth: 2 / scale,
  outlineOffset: 3 / scale,
  // eslint-disable-next-line craft-styles/no-nonstandard-shadows -- a line and no shadow: its width depends on the size of the canvas, which no class knows
  ...(isChosen ? { boxShadow: `0 0 0 ${2 / scale}px var(--focus-ring)` } : {}),
})

/** The name above such a frame: its letters and its distance are as large at each size of the canvas. */
export const frameName = (scale: number, size = 14): React.CSSProperties => ({ fontSize: Math.max(14, size / scale), lineHeight: 1.3, marginBottom: 5 / scale })

export interface DesignCanvasOverlayProps extends CanvasViewProps {
  isOpen: boolean
  onClose: () => void
  selected: number
  onSelect: (index: number) => void
}

/** All artboards side by side on a pan/zoom canvas. Click a frame to select it for export. */
export function DesignCanvasOverlay({ canvas, images, isOpen, onClose, selected, onSelect }: DesignCanvasOverlayProps) {
  const { t } = useTranslation()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const { scale, translate, isDragging, isAnimating, setIsAnimating, zoomByStep, zoomToPreset, zoomToFit, reset, surface } =
    useRichBlockInteractions({ isOpen, containerRef })

  const frames = canvas.frames
  const totalW = frames.reduce((sum, f) => sum + f.width, 0) + FRAME_GAP * (frames.length - 1)
  const totalH = Math.max(...frames.map(f => f.height)) + LABEL_SPACE
  const fit = React.useCallback(() => zoomToFit({ width: totalW, height: totalH }), [zoomToFit, totalW, totalH])

  // Start zoomed to fit: designs are often larger than the window.
  React.useEffect(() => {
    if (!isOpen) return
    const id = requestAnimationFrame(() => fit())
    return () => cancelAnimationFrame(id)
  }, [isOpen, fit])

  const frame = frames[selected] ?? frames[0]!
  const headerActions = (
    <div className="flex items-center gap-1.5">
      <ZoomControls
        scale={scale}
        minScale={RICH_BLOCK_DEFAULTS.minScale}
        maxScale={RICH_BLOCK_DEFAULTS.maxScale}
        zoomPresets={RICH_BLOCK_DEFAULTS.zoomPresets}
        onZoomIn={() => zoomByStep('in')}
        onZoomOut={() => zoomByStep('out')}
        onZoomToPreset={zoomToPreset}
        onZoomToFit={fit}
        onReset={reset}
        resetDisabled={scale === 1 && translate.x === 0 && translate.y === 0}
      />
      <CanvasExportMenu canvas={canvas} images={images} frameIndex={selected} variant="overlay" />
    </div>
  )

  return (
    <PreviewOverlay
      isOpen={isOpen}
      onClose={onClose}
      typeBadge={{ icon: LayoutTemplate, label: t('canvas.design'), variant: 'purple' }}
      title={canvas.title}
      subtitle={`${frame.name} · ${frame.width}×${frame.height}`}
      headerActions={headerActions}
    >
      <div
        ref={containerRef}
        data-testid="design-canvas"
        className="flex items-center justify-center select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring"
        {...surface}
        style={{ marginTop: -72, marginBottom: -24, height: '100vh', cursor: isDragging ? 'grabbing' : 'grab', overflow: 'hidden' }}
      >
        <div
          onTransitionEnd={() => setIsAnimating(false)}
          className="flex shrink-0 items-end"
          style={{
            gap: FRAME_GAP,
            transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
            transformOrigin: 'center center',
            transition: isAnimating ? 'transform 150ms ease-out' : 'none',
          }}
        >
          {frames.map((f, i) => (
            <figure key={i} className="m-0 flex shrink-0 flex-col gap-2">
              <figcaption className="text-label text-secondary" style={frameName(scale)}>
                {f.name} <span className="text-tertiary">{f.width}×{f.height}</span>
              </figcaption>
              <button
                type="button"
                aria-label={t('canvas.selectFrame', { name: f.name })}
                aria-pressed={i === selected}
                onClick={(e) => {
                  // once it is chosen, a press brings that place of it to the middle
                  if (i !== selected) e.stopPropagation()
                  onSelect(i)
                }}
                className={FRAME_BUTTON}
                style={{ width: f.width, height: f.height, ...frameLines(scale, i === selected) }}
              >
                <CanvasFrameImage canvas={canvas} images={images} frame={f} style={{ width: f.width, height: f.height }} />
              </button>
            </figure>
          ))}
        </div>
      </div>
    </PreviewOverlay>
  )
}
