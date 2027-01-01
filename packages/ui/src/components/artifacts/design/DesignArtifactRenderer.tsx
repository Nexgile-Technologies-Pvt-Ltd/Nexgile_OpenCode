/**
 * DesignArtifactRenderer: a design artifact (ART-42, #275) as all its frames side by side on a
 * pan and zoom canvas, each labelled with its name and size. Zoom to fit shows every frame;
 * selecting a frame shows it alone; the design rules' findings are listed under the canvas.
 *
 * Exports: PNG at the frame's own pixel size and SVG per frame, PowerPoint with one frame per
 * slide (the canvas engine's exports). The renderer takes the design's JSON as the artifact
 * stores it and compiles it with the canvas engine, so the chat's ```design fence and the
 * artifact draw the same way.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowLeft, LayoutTemplate } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { compileCanvasSpec, CanvasSpecError, type CanvasTheme, type CompiledCanvas } from '../../canvas/canvas-spec'
import { CanvasExportMenu, CanvasFrameImage, FRAME_BUTTON, frameLines, frameName } from '../../canvas/CanvasViews'
import { measureDesignCanvas, type DesignRuleFinding } from '../../canvas/design-rules'
import { ZoomControls } from '../../overlay/ZoomControls'
import { RICH_BLOCK_DEFAULTS } from '../../overlay/rich-block-interaction-spec'
import { useRichBlockInteractions } from '../../overlay/useRichBlockInteractions'
import { useCanvasImages } from '../../canvas/useCanvasImages'

const FRAME_GAP = 96
const LABEL_SPACE = 40
/** Lower than the default 25% so a design of three or four desktop frames fits the viewer whole. */
const DESIGN_MIN_SCALE = 0.1

export interface DesignArtifactRendererProps {
  /** The design's JSON (`{ title, theme, frames: [...] }`), as text or parsed */
  content: unknown
  /** Local image data by `src` (the host resolves files) */
  images?: ReadonlyMap<string, string>
  /** Height of the canvas area in px (default 560) */
  height?: number
  /** Fill the parent's height instead (the artifact viewer and side panel); refits when it resizes */
  fill?: boolean
  /** The theme a design without its own `"theme"` is drawn in (the viewer's light or dark, or the design system's) */
  defaultTheme?: CanvasTheme
  className?: string
}

export type CompiledDesign = { ok: true; canvas: CompiledCanvas; findings: DesignRuleFinding[] } | { ok: false; error: string }

export function compileDesignContent(content: unknown, defaultTheme?: CanvasTheme): CompiledDesign {
  try {
    const raw = typeof content === 'string' ? JSON.parse(content) : content
    const canvas = compileCanvasSpec(raw, 'design', undefined, { defaultTheme })
    return { ok: true, canvas, findings: measureDesignCanvas(canvas) }
  } catch (e) {
    return { ok: false, error: e instanceof CanvasSpecError || e instanceof SyntaxError ? e.message : String(e) }
  }
}

export function DesignArtifactRenderer({ content, images: givenImages, height = 560, fill = false, defaultTheme, className }: DesignArtifactRendererProps) {
  const { t } = useTranslation()
  const compiled = React.useMemo(() => compileDesignContent(content, defaultTheme), [content, defaultTheme])
  // The design's local images, read through the platform unless the host hands them in
  const loadedImages = useCanvasImages(givenImages || !compiled.ok ? undefined : compiled.canvas)
  const images = givenImages ?? loadedImages
  const [selected, setSelected] = React.useState(0)
  const [alone, setAlone] = React.useState(false)
  const containerRef = React.useRef<HTMLDivElement>(null)
  const { scale, translate, isDragging, isAnimating, setIsAnimating, zoomByStep, zoomToPreset, zoomToFit, reset, surface } =
    useRichBlockInteractions({ isOpen: true, containerRef, keyboardShortcuts: false, minScale: DESIGN_MIN_SCALE })

  const frames = compiled.ok ? compiled.canvas.frames : []
  const shown = alone ? frames.slice(selected, selected + 1) : frames
  const totalW = shown.reduce((sum, f) => sum + f.width, 0) + FRAME_GAP * Math.max(shown.length - 1, 0)
  const totalH = Math.max(1, ...shown.map((f) => f.height)) + LABEL_SPACE
  const fit = React.useCallback(() => zoomToFit({ width: totalW, height: totalH }), [zoomToFit, totalW, totalH])

  // Fit when the design or the view (all frames, or one) changes.
  const fitKey = `${alone}:${selected}:${totalW}:${totalH}`
  React.useEffect(() => {
    const id = requestAnimationFrame(() => fit())
    return () => cancelAnimationFrame(id)
  }, [fitKey])

  // Filling the viewer: fit again when the pane is resized (the side panel's edge, the window).
  const fitRef = React.useRef(fit)
  fitRef.current = fit
  React.useEffect(() => {
    const el = containerRef.current
    if (!fill || !el || typeof ResizeObserver === 'undefined') return
    let frame = 0
    let last = ''
    const observer = new ResizeObserver(([entry]) => {
      const size = `${Math.round(entry!.contentRect.width)}x${Math.round(entry!.contentRect.height)}`
      if (size === last) return
      last = size
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => fitRef.current())
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [fill, compiled.ok])

  if (!compiled.ok) {
    return (
      <div role="alert" className={cn('rounded-md border border-subtle bg-sunken p-4 text-sm', className)}>
        <div className="mb-2 flex items-center gap-2 font-medium text-destructive">
          <AlertTriangle className="size-4" aria-hidden />
          {t('canvas.invalidSpec', { message: compiled.error })}
        </div>
      </div>
    )
  }

  const { canvas, findings } = compiled
  const frame = frames[selected] ?? frames[0]!
  const findingsFor = (id: string) => findings.filter((f) => f.frameId === id).length

  return (
    <div className={cn('flex flex-col overflow-hidden rounded-md border border-subtle bg-sunken', fill && 'h-full', className)} data-design-artifact="">
      {/* Above the canvas, so the zoom presets menu opens over it */}
      <div className="relative z-10 flex h-10 shrink-0 items-center gap-2 border-b border-subtle bg-background px-2">
        {alone ? (
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 rounded-sm px-2 text-[0.75rem] text-secondary hover:bg-fill-hover hover:text-foreground"
            onClick={() => setAlone(false)}
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            {t('designArtifact.allFrames')}
          </button>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-1 text-[0.75rem] text-secondary">
            <LayoutTemplate className="size-3.5" aria-hidden />
            {t('canvas.frameCount', { count: frames.length })}
          </span>
        )}
        <span className="min-w-0 truncate text-[0.75rem] text-tertiary" data-design-selected={frame.id}>
          {frame.name} · {frame.width}×{frame.height}
        </span>
        <span className="flex-1" />
        <ZoomControls
          scale={scale}
          minScale={DESIGN_MIN_SCALE}
          maxScale={RICH_BLOCK_DEFAULTS.maxScale}
          zoomPresets={RICH_BLOCK_DEFAULTS.zoomPresets}
          onZoomIn={() => zoomByStep('in')}
          onZoomOut={() => zoomByStep('out')}
          onZoomToPreset={zoomToPreset}
          onZoomToFit={fit}
          onReset={reset}
          resetDisabled={scale === 1 && translate.x === 0 && translate.y === 0}
        />
        <CanvasExportMenu canvas={canvas} images={images} frameIndex={selected} variant="overlay" pngScale={1} />
      </div>

      <div
        ref={containerRef}
        data-testid="design-artifact-canvas"
        className={cn('relative flex select-none items-center justify-center overflow-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring', fill && 'min-h-0 flex-1')}
        style={{ height: fill ? undefined : height, cursor: isDragging ? 'grabbing' : 'grab' }}
        {...surface}
        // Pan and zoom place the frames; focusing a frame that is partly outside (Tab) must not scroll the view
        onScroll={(e) => {
          e.currentTarget.scrollTop = 0
          e.currentTarget.scrollLeft = 0
        }}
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
          {shown.map((f) => {
            const index = frames.indexOf(f)
            const count = findingsFor(f.id)
            return (
              <figure key={f.id} className="m-0 flex shrink-0 flex-col gap-2" data-design-frame={f.id}>
                <figcaption className="text-secondary" style={frameName(scale, 13)}>
                  {f.name} <span className="text-tertiary">{f.width}×{f.height}</span>
                  {count > 0 && <span className="ml-2 text-info">⚠ {count}</span>}
                </figcaption>
                <button
                  type="button"
                  aria-label={t('designArtifact.viewFrame', { name: f.name })}
                  aria-pressed={alone ? undefined : index === selected}
                  onClick={(e) => {
                    // once it is the only one, a press brings that place of it to the middle
                    if (!alone) e.stopPropagation()
                    setSelected(index)
                    setAlone(true)
                  }}
                  className={FRAME_BUTTON}
                  style={{ width: f.width, height: f.height, ...frameLines(scale, !alone && index === selected) }}
                >
                  <CanvasFrameImage canvas={canvas} images={images} frame={f} alt={f.name} style={{ width: f.width, height: f.height }} />
                </button>
              </figure>
            )
          })}
        </div>
      </div>

      {findings.length > 0 && (
        <details className="border-t border-subtle bg-background px-3 py-2 text-[0.75rem]" data-design-findings="" data-artifact-foot="">
          <summary className="cursor-pointer text-secondary">
            <AlertTriangle className="mr-1 inline size-3.5 text-info" aria-hidden />
            {t('designArtifact.findings', { count: findings.length })}
          </summary>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-tertiary">
            {findings.map((f, i) => (
              <li key={i} data-design-finding={f.kind}>
                {t(`designArtifact.rule.${f.kind}`, { frame: frames.find((x) => x.id === f.frameId)?.name ?? '' })}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}
