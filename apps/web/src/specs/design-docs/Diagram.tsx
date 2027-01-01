/**
 * A ```mermaid block of a text that is read: an item, a comment, feedback, an answer of the agent (WRK-5). It looks as in a design,
 * because the same code draws it (`diagram-drawer.ts`). A press opens it large. Its text stands folded under it, for whoever cannot
 * see the drawing; until it is drawn, and when it cannot be, the text is what shows, with the reason in one line.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import { drawDiagram, type DrawDiagram } from './diagram-drawer'
import { drawingOf, fitIntoText } from './drawing-svg'
import { openLargeDiagram } from './mermaid-large'
import { previewMessage, type MermaidPreview } from './mermaid-preview'

/** Code as it was written. One with a line that is wider than its place can be moved with the arrow keys, so it takes the focus. */
export function CodeText({ text }: { text: string }) {
  const place = useRef<HTMLPreElement>(null)
  const [isWide, setIsWide] = useState(false)
  useEffect(() => {
    const code = place.current
    if (!code) return
    const observer = new ResizeObserver(() => setIsWide(code.scrollWidth > code.clientWidth))
    observer.observe(code)
    return () => observer.disconnect()
  }, [text])
  return (
    <pre ref={place} tabIndex={isWide ? 0 : undefined} className="overflow-x-auto rounded bg-foreground/[0.06] p-1.5 font-mono text-[0.9em] outline-none focus-visible:ring-2 focus-visible:ring-accent">
      <code>{text}</code>
    </pre>
  )
}

export interface DiagramProps {
  source: string
  /** False where the page shows the text of the block anyway. */
  withText?: boolean
  draw?: DrawDiagram
}

/** 'missing': the code that draws did not arrive. */
type Shown = MermaidPreview | { kind: 'drawing' } | { kind: 'missing' }

export function Diagram({ source, withText = true, draw = drawDiagram }: DiagramProps) {
  const { t } = useTranslation()
  const [last, setLast] = useState<{ source: string; shown: Shown } | null>(null)
  const [tries, setTries] = useState(0)

  useEffect(() => {
    const asked = new AbortController()
    const show = (shown: Shown) => { if (!asked.signal.aborted) setLast({ source, shown }) }
    draw(source, asked.signal).then(show, () => show({ kind: 'missing' }))
    return () => asked.abort()
  }, [source, draw, tries])

  const shown: Shown = last?.source === source ? last.shown : { kind: 'drawing' }
  const svg = shown.kind === 'svg' ? shown.svg : null
  const put = useCallback((place: HTMLSpanElement | null) => {
    const drawing = place && svg ? drawingOf(svg) : null
    if (drawing) fitIntoText(drawing)
    place?.replaceChildren(...(drawing ? [drawing] : []))
  }, [svg])

  const said =
    shown.kind === 'drawing' ? t('specs.designDocs.mermaid.drawing')
    : shown.kind === 'missing' ? t('specs.designDocs.mermaid.missing')
    // A design is on GitHub too, which draws more kinds; an item or a comment is only here
    : shown.kind === 'notDrawn' ? t('specs.designDocs.mermaid.otherKind')
    : previewMessage(shown, t)
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-diagram={svg ? 'drawn' : shown.kind} aria-busy={shown.kind === 'drawing' || undefined}>
      {svg ? (
        <div className="group/drawing relative min-w-0 rounded-md border border-border bg-background p-2 hover:border-accent">
          <span ref={put} className="block min-w-0" data-diagram-drawing="" />
          {/* Over the drawing and not around it: the words of the drawing are not the name of the button */}
          <button
            type="button"
            aria-label={t('specs.designDocs.mermaid.openLarge')}
            aria-haspopup="dialog"
            onClick={(event) => openLargeDiagram({ svg, source }, t, event.currentTarget)}
            className="absolute inset-0 cursor-zoom-in rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent print:hidden"
            data-diagram-open=""
          >
            <span aria-hidden="true" className="absolute end-1 top-1 rounded-md border border-border bg-background p-1 text-secondary opacity-0 group-hover/drawing:opacity-100 group-focus-within/drawing:opacity-100 pointer-coarse:opacity-100 finger:opacity-100">
              <Maximize2 className="size-3.5" />
            </span>
          </button>
        </div>
      ) : withText && <CodeText text={source} />}
      {said && (
        <figcaption className="text-label-sm text-foreground/70 wrap-anywhere">
          {said}
          {shown.kind === 'missing' && (
            <button
              type="button"
              className="ms-1 rounded-sm text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              onClick={() => {
                setLast(null)
                setTries((n) => n + 1)
              }}
              data-diagram-again=""
            >
              {t('common.retry')}
            </button>
          )}
        </figcaption>
      )}
      {svg && withText && (
        <details>
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.diagramSource')}</summary>
          <CodeText text={source} />
        </details>
      )}
    </figure>
  )
}
