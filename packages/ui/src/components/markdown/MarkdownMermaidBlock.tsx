import * as React from 'react'
import { Maximize2, Workflow } from 'lucide-react'
import { CodeBlock } from './CodeBlock'
import { MermaidDiagramError } from './MermaidDiagramError'
import { MermaidPreviewOverlay } from '../overlay/MermaidPreviewOverlay'
import { renderInlineMermaidSvg } from './mermaid-inline-svg'
import { useScrollFade } from './useScrollFade'
import { PreviewBlockAction, PreviewBlockFrame, PreviewBlockHeader } from './PreviewBlockChrome'
import { SaveBlockAsArtifactAction } from './save-as-artifact'
import { DRAWN_FROM } from '../../lib/copied-part'
import { useTranslation } from 'react-i18next'

// ============================================================================
// MarkdownMermaidBlock — renders mermaid code fences as SVG diagrams.
//
// Uses beautiful-mermaid to parse flowchart text and produce an SVG string.
// Falls back to a plain code block if rendering fails (invalid syntax, etc).
//
// Theming: Colors are passed as CSS variable references (var(--background),
// var(--foreground), etc.) so the SVG inherits from the app's theme system
// via CSS cascade. Theme switches (light/dark, preset changes) apply
// automatically without re-rendering — the browser resolves the variables.
//
// Wide diagrams: Horizontal diagrams (graph LR) with many nodes can become
// unreadably small when fit to container width. To fix this, we enforce a
// minimum rendered height (MIN_READABLE_HEIGHT). If the natural scale would
// produce a height below this threshold, we scale up and allow horizontal
// scroll. A CSS mask gradient fades the edges to indicate scrollable content.
// ============================================================================

// Minimum rendered height for diagrams. Wide horizontal diagrams are scaled
// up to at least this height to keep text readable, with horizontal scroll.
const MIN_READABLE_HEIGHT = 280

// Fade zone size for scroll indicators (px)
const FADE_SIZE = 32

// Small overflow threshold — if diagram overflows by less than this, scale to fit
const SMALL_OVERFLOW_THRESHOLD = 200

// Tallest diagram that scrolls sideways: its scroll bar is still on the screen with it
const MAX_SCROLL_HEIGHT = 800

/** Parse width/height from an SVG string's root element attributes. */
function parseSvgDimensions(svgString: string): { width: number; height: number } | null {
  const widthMatch = svgString.match(/width="(\d+(?:\.\d+)?)"/)
  const heightMatch = svgString.match(/height="(\d+(?:\.\d+)?)"/)
  if (!widthMatch?.[1] || !heightMatch?.[1]) return null
  return { width: parseFloat(widthMatch[1]), height: parseFloat(heightMatch[1]) }
}

export interface DiagramScale {
  scale: number
  /** Set when the diagram is not shown at its natural size in the flow. */
  width?: number
  height?: number
  needsScroll: boolean
}

/**
 * How large a diagram is drawn in a column of `containerWidth`.
 *
 * One that would become too flat to read keeps MIN_READABLE_HEIGHT and scrolls sideways, never larger
 * than its natural size, so that small diagrams are not blown up. One that is wider than the column
 * and taller than MAX_SCROLL_HEIGHT is fitted to the column: at its natural size its scroll bar is off
 * the screen, and what is left of the first node is an empty well. The full screen view zooms in.
 */
export function scaleDiagramToWidth(
  dims: { width: number; height: number },
  containerWidth: number,
): DiagramScale {
  const fitScale = containerWidth / dims.width
  const fitted = { scale: fitScale, width: containerWidth, height: dims.height * fitScale, needsScroll: false }

  if (fitted.height >= MIN_READABLE_HEIGHT) {
    const overflow = dims.width - containerWidth
    if (overflow <= 0) return { scale: 1, needsScroll: false }
    if (overflow < SMALL_OVERFLOW_THRESHOLD || dims.height > MAX_SCROLL_HEIGHT) return fitted
    return { scale: 1, width: dims.width, height: dims.height, needsScroll: true }
  }

  // Too flat at the column's width: scale up to MIN_READABLE_HEIGHT, but cap at 100% (natural size).
  const scale = Math.min(MIN_READABLE_HEIGHT / dims.height, 1)
  const width = dims.width * scale
  const overflow = width - containerWidth
  if (overflow > 0 && overflow < SMALL_OVERFLOW_THRESHOLD) return fitted
  return { scale, width, height: dims.height * scale, needsScroll: overflow > 0 }
}

export interface MarkdownMermaidBlockProps {
  code: string
  className?: string
  /** Whether to show the inline expand button. Default true.
   *  Set to false when the mermaid block is the first block in a message,
   *  where the TurnCard's own fullscreen button already occupies the same position. */
  showExpandButton?: boolean
  /** Whether clicking/tapping the inline diagram should open fullscreen.
   *  Enabled by default for chat parity with image blocks; editor node-views can disable it. */
  tapToOpen?: boolean
  /** Optional minimum block height to reserve space before responsive sizing settles. */
  minHeight?: number
  /** When the source does not parse, say why above the source (doc artifacts, ART-17). */
  showError?: boolean
}

export function MarkdownMermaidBlock({ code, className, showExpandButton = true, tapToOpen = true, minHeight, showError = false }: MarkdownMermaidBlockProps) {
  const { t } = useTranslation()
  // Render synchronously — no flash between CodeBlock and SVG.
  // Colors are CSS variable references so the SVG inherits from the app's theme
  // via CSS cascade. Theme switches apply automatically without re-rendering.
  // The SVG is cleaned before it goes into the page (WEB-10, mermaid-inline-svg.ts).
  const { svg, error } = React.useMemo(() => {
    try {
      return {
        svg: renderInlineMermaidSvg(code),
        error: null,
      }
    } catch (err) {
      return { svg: null, error: err instanceof Error ? err : new Error(String(err)) }
    }
  }, [code])

  const [isFullscreen, setIsFullscreen] = React.useState(false)
  const { scrollRef, maskImage } = useScrollFade(FADE_SIZE)

  // Stable container width — measured via useLayoutEffect (before browser paint)
  // to avoid the flash caused by scrollRef.current being null on first render.
  const [containerWidth, setContainerWidth] = React.useState(0)

  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (el) setContainerWidth(el.clientWidth)
  }, [svg])

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const scaledDims = React.useMemo(() => {
    const dims = svg ? parseSvgDimensions(svg) : null
    return dims && containerWidth ? scaleDiagramToWidth(dims, containerWidth) : null
  }, [svg, containerWidth])

  // On error, fall back to a plain code block showing the mermaid source
  if (error) {
    if (showError) return <MermaidDiagramError message={error.message} code={code} className={className} />
    return <CodeBlock code={code} language="mermaid" mode="full" className={className} />
  }

  // Fallback: if SVG is null (should be caught by error above, but just in case)
  if (!svg) {
    return <CodeBlock code={code} language="mermaid" mode="full" className={className} />
  }

  const minHeightStyle = minHeight != null ? { minHeight: `${minHeight}px` } : undefined

  // Scaling mode: when dimensions are provided OR scale !== 1
  // This is separate from needsScroll — we may scale to fit without scrolling
  const needsScaling = scaledDims && (scaledDims.width != null || scaledDims.scale !== 1)

  return (
    <>
      {/* The diagram in a well: header (title · fullscreen) over the diagram area */}
      <PreviewBlockFrame className={className} {...{ [DRAWN_FROM]: code }}>
        {/* The expand button is omitted when showExpandButton is false (editor node views) */}
        <PreviewBlockHeader icon={<Workflow />} title={t('overlay.mermaidDiagram')}>
          <SaveBlockAsArtifactAction kind="mermaid" code={code} />
          {showExpandButton && (
            <PreviewBlockAction
              aria-label={t('common.viewFullscreen')}
              icon={<Maximize2 />}
              onClick={() => setIsFullscreen(true)}
            />
          )}
        </PreviewBlockHeader>

        {/* Scroll container with fade mask for overflow indication.
            CSS mask gradient fades the edges when content is scrollable.
            No padding of its own: the rendered SVG carries a 40px canvas margin. */}
        <div
          ref={scrollRef}
          style={{
            overflowX: 'auto',
            overflowY: 'hidden',
            maskImage,
            WebkitMaskImage: maskImage,
            ...minHeightStyle,
          }}
        >
          {/* Size wrapper — uses explicit dimensions when scaling or scrolling.
              Block display for scaled/scrolling content, flex center for natural fit. */}
          <div
            style={{
              width: needsScaling && scaledDims?.width ? `${scaledDims.width}px` : undefined,
              height: needsScaling && scaledDims?.height ? `${scaledDims.height}px` : undefined,
              display: needsScaling ? 'block' : 'flex',
              justifyContent: needsScaling ? undefined : 'center',
              margin: needsScaling && !scaledDims?.needsScroll ? '0 auto' : undefined,
              cursor: tapToOpen ? 'pointer' : undefined,
            }}
            onClick={tapToOpen ? () => setIsFullscreen(true) : undefined}
            role={tapToOpen ? 'button' : undefined}
            aria-label={tapToOpen ? t('preview.openMermaidFullscreen') : undefined}
            tabIndex={tapToOpen ? 0 : undefined}
            className="focus-visible:-outline-offset-2"
            onKeyDown={tapToOpen ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setIsFullscreen(true)
              }
            } : undefined}
          >
            {/* SVG container — CSS transform scales the SVG visually.
                transform-origin: top left ensures scaling expands down and right. */}
            <div
              dangerouslySetInnerHTML={{ __html: svg }}
              style={{
                transformOrigin: 'top left',
                transform: scaledDims && scaledDims.scale !== 1 ? `scale(${scaledDims.scale})` : undefined,
              }}
            />
          </div>
        </div>
      </PreviewBlockFrame>

      {/* Fullscreen overlay with zoom/pan */}
      <MermaidPreviewOverlay
        isOpen={isFullscreen}
        onClose={() => setIsFullscreen(false)}
        svg={svg}
        code={code}
      />
    </>
  )
}
