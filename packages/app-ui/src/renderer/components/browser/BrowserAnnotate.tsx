/**
 * Annotate (BRW-07): the user marks what is wrong on a still picture of the page (boxes and points,
 * each with a note, or a note about the whole page) and sends the marked picture with the notes to
 * the chat composer under "Browser Feedback", for them to finish and send.
 *
 * While the user annotates, the Browser panel's native page view steps aside and `AnnotateCanvas`
 * shows the picture taken when Annotate was pressed, so fractions of it are fractions of the page.
 * `AnnotateBar` holds the notes and Send / Cancel. `composeAnnotatedImage` draws the numbered marks
 * into the picture for the chat.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Send, StickyNote, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  BROWSER_ANNOTATION_NOTE_CHARS,
  annotationNumbers,
  markFromDrag,
  type BrowserAnnotation,
} from '@nexgile/shared/protocol'

export interface AnnotationDraft extends BrowserAnnotation {
  id: number
}

const MARK_COLOR = '#e5484d'
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))

interface AnnotateCanvasProps {
  imageSrc: string
  items: AnnotationDraft[]
  active: number | undefined
  full: boolean
  onAdd: (mark: Omit<BrowserAnnotation, 'note'>) => void
  onSelect: (id: number) => void
}

/** The picture of the page with the marks over it; drag draws a box, a click marks a spot. */
export function AnnotateCanvas({ imageSrc, items, active, full, onAdd, onSelect }: AnnotateCanvasProps) {
  const { t } = useTranslation()
  const surface = React.useRef<HTMLDivElement | null>(null)
  const [drag, setDrag] = React.useState<{ start: { x: number; y: number }; end: { x: number; y: number } } | undefined>()
  const numbers = annotationNumbers(items)

  const at = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = surface.current?.getBoundingClientRect()
    if (!rect || rect.width < 1 || rect.height < 1) return undefined
    return { x: clamp01((event.clientX - rect.left) / rect.width), y: clamp01((event.clientY - rect.top) / rect.height) }
  }
  const preview = drag ? markFromDrag(drag.start, drag.end) : undefined
  const place = (mark: Pick<BrowserAnnotation, 'kind' | 'x' | 'y' | 'width' | 'height'>): React.CSSProperties => ({
    left: `${mark.x * 100}%`,
    top: `${mark.y * 100}%`,
    ...(mark.kind === 'box' ? { width: `${mark.width * 100}%`, height: `${mark.height * 100}%` } : {}),
  })

  return (
    <div data-browser-annotate="" className="absolute inset-0 overflow-auto bg-background">
      <div className="relative mx-auto w-full">
        <img src={imageSrc} alt="" draggable={false} className="block w-full select-none" />
        <div
          ref={surface}
          role="img"
          aria-label={t('browser.annotate.canvas')}
          data-full={full || undefined}
          className={cn('absolute inset-0', full ? 'cursor-not-allowed' : 'cursor-crosshair')}
          onPointerDown={(event) => {
            if (full || event.button !== 0) return
            const point = at(event)
            if (!point) return
            event.preventDefault()
            event.currentTarget.setPointerCapture?.(event.pointerId)
            setDrag({ start: point, end: point })
          }}
          onPointerMove={(event) => {
            const point = drag ? at(event) : undefined
            if (drag && point) setDrag({ start: drag.start, end: point })
          }}
          onPointerUp={(event) => {
            if (!drag) return
            const point = at(event)
            setDrag(undefined)
            onAdd(markFromDrag(drag.start, point ?? drag.end))
          }}
          onPointerCancel={() => setDrag(undefined)}
        >
          {items.filter(item => item.kind !== 'page').map(item => (
            <button
              key={item.id}
              type="button"
              data-annotate-mark={item.kind}
              aria-label={t('browser.annotate.mark', { number: numbers.get(item) })}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onSelect(item.id)}
              style={place(item)}
              className={cn(
                'absolute',
                item.kind === 'box'
                  ? 'rounded-[2px] border-2 border-[#e5484d] bg-[#e5484d]/10'
                  : 'size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#e5484d]',
                item.id === active && 'ring-2 ring-[#e5484d]/40',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'absolute flex size-5 items-center justify-center rounded-full bg-[#e5484d] text-[0.6875rem] font-semibold leading-none text-white',
                  item.kind === 'box' ? '-left-2.5 -top-2.5' : 'left-2 -top-5',
                )}
              >
                {numbers.get(item)}
              </span>
            </button>
          ))}
          {preview && (
            <div
              data-draft="true"
              style={place(preview)}
              className={cn(
                'pointer-events-none absolute',
                preview.kind === 'box' ? 'border-2 border-dashed border-[#e5484d]' : 'size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#e5484d]',
              )}
            />
          )}
        </div>
      </div>
    </div>
  )
}

interface AnnotateBarProps {
  items: AnnotationDraft[]
  active: number | undefined
  full: boolean
  stale: boolean
  sending: boolean
  onNote: (id: number, note: string) => void
  onRemove: (id: number) => void
  onSelect: (id: number) => void
  onAddPageNote: () => void
  onSend: () => void
  onCancel: () => void
}

/** The notes, one per mark (and the page notes), with Note about the whole page, Cancel and Send to chat. */
export function AnnotateBar({ items, active, full, stale, sending, onNote, onRemove, onSelect, onAddPageNote, onSend, onCancel }: AnnotateBarProps) {
  const { t } = useTranslation()
  const numbers = annotationNumbers(items)
  const inputs = React.useRef(new Map<number, HTMLInputElement>())

  React.useEffect(() => {
    if (active !== undefined) inputs.current.get(active)?.focus()
  }, [active])

  const nameOf = (item: AnnotationDraft) =>
    item.kind === 'page' ? t('browser.annotate.pageNote') : t('browser.annotate.mark', { number: numbers.get(item) })

  return (
    <div
      role="region"
      aria-label={t('browser.annotate.title')}
      data-browser-annotate-bar=""
      className="shrink-0 border-b border-subtle bg-background px-3 py-2 text-[0.8125rem]"
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); onCancel() }
      }}
    >
      {/* The panel can be 360 px wide: the buttons then go on a second line, none is cut off */}
      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
        <div className="mr-auto shrink-0 font-medium text-foreground">{t('browser.annotate.title')}</div>
        <button
          type="button"
          disabled={full}
          onClick={onAddPageNote}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md px-2 text-secondary hover:bg-fill-hover hover:text-foreground disabled:pointer-events-none disabled:text-disabled"
        >
          <StickyNote className="size-3.5" aria-hidden="true" />
          {t('browser.annotate.addPageNote')}
        </button>
        <button type="button" onClick={onCancel} className="flex h-7 shrink-0 items-center rounded-md px-2 text-secondary hover:bg-fill-hover hover:text-foreground">
          {t('browser.annotate.cancel')}
        </button>
        <button
          type="button"
          disabled={items.length === 0 || sending}
          onClick={onSend}
          className="state-overlay flex h-7 shrink-0 items-center gap-1 rounded-md bg-accent-solid px-2.5 font-medium text-on-accent disabled:opacity-50"
        >
          <Send className="size-3.5" aria-hidden="true" />
          {sending ? t('browser.annotate.sending') : t('browser.annotate.send')}
        </button>
      </div>
      <div role={full ? 'alert' : undefined} data-full={full || undefined} className={cn('mt-0.5 text-secondary', full && 'text-info')}>
        {full ? t('browser.annotate.full', { count: items.length }) : t('browser.annotate.hint')}
      </div>
      {stale && <div role="note" className="mt-1.5 rounded bg-info-tint px-2 py-1 text-info">{t('browser.annotate.stale')}</div>}
      <div className="mt-2 max-h-[104px] overflow-y-auto">
        {items.length === 0 ? (
          <p className="text-tertiary">{t('browser.annotate.empty')}</p>
        ) : (
          <ol className="flex flex-col gap-1">
            {items.map(item => (
              <li key={item.id} data-kind={item.kind} className="flex items-center gap-2">
                {item.kind === 'page'
                  ? <StickyNote className="size-4 shrink-0 text-secondary" aria-hidden="true" />
                  : <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#e5484d] text-[0.6875rem] font-semibold text-white">{numbers.get(item)}</span>}
                <input
                  ref={(element) => { if (element) inputs.current.set(item.id, element); else inputs.current.delete(item.id) }}
                  type="text"
                  value={item.note}
                  readOnly={sending}
                  maxLength={BROWSER_ANNOTATION_NOTE_CHARS}
                  placeholder={t('browser.annotate.notePlaceholder')}
                  aria-label={t('browser.annotate.noteFor', { name: nameOf(item) })}
                  onFocus={() => onSelect(item.id)}
                  onChange={(event) => onNote(item.id, event.target.value)}
                  enterKeyHint="send"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !sending) { event.preventDefault(); onSend() }
                  }}
                  className="h-7 min-w-0 flex-1 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-foreground placeholder:text-tertiary"
                />
                <button
                  type="button"
                  aria-label={t('browser.annotate.remove', { name: nameOf(item) })}
                  onClick={() => onRemove(item.id)}
                  className="flex size-6 shrink-0 items-center justify-center rounded text-tertiary hover:bg-fill-hover hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  )
}

/** The picture with every mark drawn in red and numbered as in the notes, as a PNG (base64, no prefix). */
export async function composeAnnotatedImage(imageBase64: string, items: BrowserAnnotation[]): Promise<string> {
  const image = new Image()
  image.src = `data:image/png;base64,${imageBase64}`
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no 2D canvas')
  context.drawImage(image, 0, 0)
  const scale = Math.max(1, canvas.width / 900)
  const numbers = annotationNumbers(items)
  const badge = (x: number, y: number, n: number) => {
    const r = 11 * scale
    context.fillStyle = MARK_COLOR
    context.beginPath()
    context.arc(x, y, r, 0, Math.PI * 2)
    context.fill()
    context.fillStyle = '#fff'
    context.font = `600 ${13 * scale}px system-ui, sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(String(n), x, y + 0.5)
  }
  for (const item of items) {
    const n = numbers.get(item)
    if (n === undefined) continue
    const x = item.x * canvas.width
    const y = item.y * canvas.height
    context.strokeStyle = MARK_COLOR
    context.lineWidth = 3 * scale
    if (item.kind === 'box') {
      context.strokeRect(x, y, item.width * canvas.width, item.height * canvas.height)
      badge(Math.max(11 * scale, x), Math.max(11 * scale, y), n)
    } else {
      context.fillStyle = MARK_COLOR
      context.beginPath()
      context.arc(x, y, 6 * scale, 0, Math.PI * 2)
      context.fill()
      badge(Math.min(canvas.width - 11 * scale, x + 16 * scale), Math.max(11 * scale, y - 16 * scale), n)
    }
  }
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '')
}
