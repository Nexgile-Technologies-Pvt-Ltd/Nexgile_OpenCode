/**
 * SlidesArtifactRenderer (ART-33, #266): a `slides` artifact, or a deck from a ```slides block.
 *
 * The current slide large, the filmstrip beside it, keyboard navigation, Present (fullscreen,
 * arrows, Esc), a speaker-notes toggle, slide numbers, the export menu (PowerPoint, PDF, PNG and
 * SVG of a slide) and the deck check's findings. The content is the deck's canvas JSON:
 * `canvas-spec.ts` stays its one compiler. A new version (an `update_artifact`) arrives as new
 * `content` and the viewer redraws in place, on the same slide.
 *
 * A deck without its own `"theme"` is drawn with `defaultTheme` (the design system in force, see
 * `design-theme.ts`) instead of the canvas built-ins.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { NotebookText, Play } from 'lucide-react'
import { cn } from '../../lib/utils'
import { CanvasSpecError, compileCanvasSpec, type CanvasTheme, type CompiledCanvas } from './canvas-spec'
import { useCanvasImages } from './useCanvasImages'
import { CanvasExportMenu, CanvasFrameImage, SlidePresenter, useSlideKeys } from './CanvasViews'
import type { DeckFinding } from './deck-rules'

export interface SlidesArtifactRendererProps {
  /** The deck's canvas JSON (a `slides` artifact's content) */
  content?: string
  /** Or a deck already compiled (a ```slides block) */
  canvas?: CompiledCanvas
  /** Title shown for the deck (the artifact's name); the spec's own otherwise */
  title?: string
  /** The theme a deck without `"theme"` uses (the design system in force) */
  defaultTheme?: CanvasTheme
  /** Local images resolved to data URLs, by path */
  images?: ReadonlyMap<string, string>
  /** Controlled current slide (0-based); uncontrolled when absent */
  index?: number
  onIndexChange?: (index: number) => void
  /** Present from outside (the chat block's own button); the renderer's presenter otherwise */
  onPresent?: () => void
  /** Deck-check findings returned with the version */
  findings?: readonly DeckFinding[]
  /** Arrow keys: while focus is inside the viewer (default), from anywhere in the window, or off */
  keyboard?: 'focus' | 'window' | 'none'
  /** Speaker notes shown at first (default true) */
  notesOpen?: boolean
  /** Upper bound of the slide's height, as CSS */
  slideMaxHeight?: string
  className?: string
}

/** Compiles the content; keeps the last good deck while a new version does not compile. */
function useCompiledDeck(content: string | undefined, canvas: CompiledCanvas | undefined, title: string | undefined, defaultTheme: CanvasTheme | undefined) {
  return React.useMemo((): { canvas?: CompiledCanvas; error?: string } => {
    if (canvas) return { canvas }
    if (content === undefined) return { error: 'No deck' }
    try {
      return { canvas: compileCanvasSpec(JSON.parse(content), 'slides', title, { defaultTheme }) }
    } catch (error) {
      if (error instanceof SyntaxError) return { error: `invalid JSON (${error.message})` }
      return { error: error instanceof CanvasSpecError || error instanceof Error ? error.message : String(error) }
    }
  }, [content, canvas, title, defaultTheme])
}

export function SlidesArtifactRenderer({
  content,
  canvas: compiled,
  title,
  defaultTheme,
  images: givenImages,
  index: controlledIndex,
  onIndexChange,
  onPresent,
  findings,
  keyboard = 'focus',
  notesOpen = true,
  slideMaxHeight = '62vh',
  className,
}: SlidesArtifactRendererProps) {
  const { t } = useTranslation()
  const { canvas, error } = useCompiledDeck(content, compiled, title, defaultTheme)
  // A ```slides block hands its images in; an artifact's local images are read here
  const loadedImages = useCanvasImages(givenImages ? undefined : canvas)
  const images = givenImages ?? loadedImages
  const [ownIndex, setOwnIndex] = React.useState(0)
  const [showNotes, setShowNotes] = React.useState(notesOpen)
  const [presenting, setPresenting] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement>(null)

  const count = canvas?.frames.length ?? 0
  const index = Math.max(0, Math.min(controlledIndex ?? ownIndex, count - 1))
  const indexRef = React.useRef(index)
  indexRef.current = index
  const setIndex = React.useCallback<React.Dispatch<React.SetStateAction<number>>>(value => {
    const next = typeof value === 'function' ? value(indexRef.current) : value
    if (controlledIndex === undefined) setOwnIndex(next)
    onIndexChange?.(next)
  }, [controlledIndex, onIndexChange])

  // A new version with fewer slides: stay on the last one
  React.useEffect(() => {
    if (count > 0 && (controlledIndex ?? ownIndex) > count - 1) setIndex(count - 1)
  }, [count, controlledIndex, ownIndex, setIndex])

  useSlideKeys(keyboard === 'window' && !presenting && count > 0, count, setIndex, false)

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (keyboard !== 'focus' || presenting || e.metaKey || e.ctrlKey || e.altKey) return
    const next = ['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)
    const prev = ['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)
    if (next) setIndex(i => Math.min(count - 1, i + 1))
    else if (prev) setIndex(i => Math.max(0, i - 1))
    else if (e.key === 'Home') setIndex(0)
    else if (e.key === 'End') setIndex(count - 1)
    else return
    e.preventDefault()
  }

  if (!canvas) {
    return (
      <div role="alert" className={cn('rounded-md border border-destructive/40 bg-destructive/5 p-3 text-body text-destructive', className)}>
        {t('canvas.invalidSpec', { message: error })}
      </div>
    )
  }

  const frame = canvas.frames[index]!
  const present = () => (onPresent ? onPresent() : setPresenting(true))
  const byId = new Map(canvas.frames.map((f, i) => [f.id, i]))
  const deckFindings = findings ?? []

  return (
    <div
      ref={rootRef}
      role="region"
      aria-roledescription={t('canvas.slides')}
      aria-label={canvas.title}
      tabIndex={keyboard === 'focus' ? 0 : undefined}
      onKeyDown={onKeyDown}
      data-testid="slides-viewer"
      data-slide-count={count}
      data-current-slide-id={frame.id}
      className={cn('@container/slides flex min-w-0 flex-col gap-3 outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-label text-secondary tabular-nums" role="status" aria-live="polite" aria-atomic="true" data-testid="slides-position">
          {t('canvas.slidePosition', { current: index + 1, total: count })}
          <span className="sr-only">{`: ${frame.name}`}</span>
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={showNotes}
            onClick={() => setShowNotes(v => !v)}
            className="motion-press inline-flex h-control items-center gap-1.5 rounded-md bg-background px-2.5 text-label shadow-minimal hover:bg-fill-hover aria-pressed:bg-fill-hover"
          >
            <NotebookText aria-hidden className="size-3.5" />
            {t('canvas.speakerNotes')}
          </button>
          <button
            type="button"
            onClick={present}
            className="motion-press inline-flex h-control items-center gap-1.5 rounded-md bg-background px-2.5 text-label shadow-minimal hover:bg-fill-hover"
          >
            <Play aria-hidden className="size-3.5" />
            {t('canvas.present')}
          </button>
          <CanvasExportMenu canvas={canvas} images={images} frameIndex={index} variant="overlay" />
        </div>
      </div>

      <div className="flex min-h-0 gap-4">
        <nav aria-label={t('canvas.filmstrip')} className="hidden w-32 shrink-0 flex-col gap-2 overflow-y-auto overflow-x-hidden p-0.5 @[640px]/slides:flex @[960px]/slides:w-40" data-testid="slides-filmstrip" style={{ maxHeight: slideMaxHeight }}>
          {canvas.frames.map((f, i) => (
            <button
              key={f.id}
              type="button"
              aria-label={t('canvas.goToSlide', { number: i + 1, name: f.name })}
              aria-current={i === index ? 'true' : undefined}
              data-slide-id={f.id}
              onClick={() => setIndex(i)}
              className={cn('flex items-start gap-1.5 rounded-md p-1 text-left text-caption text-tertiary hover:bg-fill-hover', i === index && 'bg-fill-hover text-foreground')}
            >
              <span className="w-4 shrink-0 tabular-nums">{i + 1}</span>
              <CanvasFrameImage canvas={canvas} images={images} frame={f} className={cn('w-full min-w-0 flex-1 rounded-sm border border-subtle', i === index && 'ring-2 ring-accent')} />
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="mx-auto w-full overflow-hidden rounded-lg shadow-minimal" style={{ maxWidth: `calc(${slideMaxHeight} * ${frame.width / frame.height})` }}>
            <CanvasFrameImage canvas={canvas} images={images} frame={frame} className="w-full" alt={t('canvas.goToSlide', { number: index + 1, name: frame.name })} />
          </div>
          {/* Narrow (a side panel): the slides in a row under the stage, in place of the filmstrip */}
          <nav aria-label={t('canvas.filmstrip')} className="flex gap-2 overflow-x-auto p-0.5 pb-1.5 @[640px]/slides:hidden" data-testid="slides-strip-narrow">
            {canvas.frames.map((f, i) => (
              <button
                key={f.id}
                type="button"
                aria-label={t('canvas.goToSlide', { number: i + 1, name: f.name })}
                aria-current={i === index ? 'true' : undefined}
                onClick={() => setIndex(i)}
                className="w-24 shrink-0 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <CanvasFrameImage canvas={canvas} images={images} frame={f} alt="" className={cn('w-full rounded-sm border border-subtle', i === index && 'ring-2 ring-accent')} />
              </button>
            ))}
          </nav>
          {showNotes && (
            <section aria-label={t('canvas.speakerNotes')} className="rounded-md border border-subtle bg-background p-3" data-testid="slides-notes">
              <h3 className="mb-1 text-label-sm text-tertiary">{t('canvas.speakerNotes')}</h3>
              <p className="whitespace-pre-wrap text-body text-secondary">{frame.notes || t('canvas.noNotes')}</p>
            </section>
          )}
          {deckFindings.length > 0 && (
            <section aria-label={t('canvas.deckCheck')} className="rounded-md border border-subtle bg-background p-3" data-testid="deck-findings">
              <h3 className="mb-1 text-label-sm text-tertiary">{t('canvas.deckCheck')}</h3>
              <ul className="flex flex-col gap-1 text-body text-secondary">
                {deckFindings.map((finding, i) => {
                  const at = finding.slideId !== undefined ? byId.get(finding.slideId) : undefined
                  return (
                    <li key={i} data-rule={finding.rule}>
                      {at !== undefined ? (
                        <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => setIndex(at)}>{finding.message}</button>
                      ) : finding.message}
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
        </div>
      </div>

      {presenting && (
        <SlidePresenter
          canvas={canvas}
          images={images}
          open={presenting}
          startIndex={index}
          onClose={last => {
            setIndex(last)
            setPresenting(false)
            requestAnimationFrame(() => rootRef.current?.focus())
          }}
        />
      )}
    </div>
  )
}

/**
 * A deck in a chat card's preview: its first four slides side by side. The card shows the top of a
 * renderer drawn wide and scaled down, where the whole viewer showed only its toolbar and the top
 * of one slide.
 */
export function SlidesCardStrip({ content, title }: { content: string; title?: string }) {
  const { canvas } = useCompiledDeck(content, undefined, title, undefined)
  const images = useCanvasImages(canvas)
  if (!canvas) return null
  return (
    <div className="grid grid-cols-4 gap-3 p-4" data-testid="slides-card-strip">
      {canvas.frames.slice(0, 4).map(frame => (
        <CanvasFrameImage key={frame.id} canvas={canvas} images={images} frame={frame} className="w-full rounded-md shadow-minimal" alt="" />
      ))}
    </div>
  )
}
