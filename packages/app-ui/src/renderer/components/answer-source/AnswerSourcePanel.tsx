/**
 * Where a statement of an answer comes from: the document beside the chat, at the words that the answer names, marked.
 *
 * The app looks for the words in the document itself. When they are not there, the panel says so and shows them as the answer
 * gives them, so an invented quote is seen for what it is. A PDF is shown page by page, any other document as its text around
 * the words; the whole document opens in the app's preview.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, FileText, X } from 'lucide-react'
import { aroundPassage, fileNameOfPath, findPassage, markedPieces } from '@nexgile/ui'
import type { PdfProblem } from '@nexgile/ui/pdf/inline-preview'
import { fileTooLargeOf } from '@nexgile/shared/protocol'
import { SidePaneEdge, useSidePaneWidth } from '@/components/app-shell/SidePaneEdge'
import { Button, IconButton } from '@/components/ui/button'
import { hasOpenOverlay } from '@/lib/overlay-detection'
import { cn } from '@/lib/utils'
import { loadSourceDocument, pdfPassage, type SourceDocument } from './document-text'

const InlinePdfPreview = React.lazy(() => import('@nexgile/ui/pdf/inline-preview'))

const WIDTH_KEY = 'nexgile.answerSource.width'
const DEFAULT_WIDTH = 480
const MIN_WIDTH = 320
const MAX_WIDTH = 1000

export interface AnswerSource {
  path: string
  /** The words of the document, as the answer gives them */
  quote: string
}

type Loaded = { state: 'loading' } | { state: 'ready'; document: SourceDocument } | { state: 'failed'; words: 'failed' | 'gone' | 'tooLarge' | 'locked' }

/** Whether the document has the words: not known yet, on this page (null: a text without pages), not there, or no words at all. */
type Found = { state: 'looking' } | { state: 'found'; page: number | null } | { state: 'missing' } | { state: 'scan' }

const LOOKING: Found = { state: 'looking' }

const FAILED = {
  failed: 'chat.source.failed',
  gone: 'preview.fileMissing.text',
  tooLarge: 'preview.tooLarge.text',
  locked: 'preview.pdfLocked',
} as const

function whyNot(error: unknown): 'failed' | 'gone' | 'tooLarge' {
  if (fileTooLargeOf(error)) return 'tooLarge'
  return error instanceof Error && /\bENOENT\b/.test(error.message) ? 'gone' : 'failed'
}

function useSourceDocument(path: string): [Loaded, (problem: PdfProblem) => void] {
  const [loaded, setLoaded] = React.useState<Loaded>({ state: 'loading' })
  React.useEffect(() => {
    let stale = false
    setLoaded({ state: 'loading' })
    loadSourceDocument(path, window.electronAPI).then(
      document => { if (!stale) setLoaded({ state: 'ready', document }) },
      error => { if (!stale) setLoaded({ state: 'failed', words: whyNot(error) }) },
    )
    return () => { stale = true }
  }, [path])
  const onPdfProblem = React.useCallback((problem: PdfProblem) => setLoaded({ state: 'failed', words: problem === 'locked' ? 'locked' : 'failed' }), [])
  return [loaded, onPdfProblem]
}

/** The text around the words, and the words marked in it. */
export function TextPassage({ text, quote, name, onFound }: { text: string; quote: string; name: string; onFound: (found: Found) => void }) {
  const { t } = useTranslation()
  const ranges = React.useMemo(() => findPassage(text, quote), [text, quote])
  const part = React.useMemo(() => aroundPassage(text, ranges ?? []), [text, ranges])
  const box = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => onFound(ranges ? { state: 'found', page: null } : { state: 'missing' }), [ranges, onFound])
  React.useLayoutEffect(() => {
    const view = box.current
    const mark = view?.querySelector('mark')
    if (view) view.scrollTop = mark ? mark.offsetTop - view.clientHeight / 3 : 0
  }, [ranges])

  return (
    <>
      {/* Focusable, so a keyboard scrolls it (axe: scrollable-region-focusable) */}
      <div
        ref={box}
        role="region"
        aria-label={name}
        tabIndex={0}
        className="relative min-h-0 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-paper p-5 text-label leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-source-text=""
      >
        {markedPieces(text.slice(part.start, part.end), ranges ?? [], part.start).map((piece, index) => piece.marked
          ? <mark key={index} className="rounded-none border-b-2 border-info bg-info-tint text-foreground">{piece.text}</mark>
          : <React.Fragment key={index}>{piece.text}</React.Fragment>)}
      </div>
      {(part.start > 0 || part.end < text.length) && <p className="shrink-0 text-label-sm text-secondary" data-source-part="">{t('chat.source.part')}</p>}
    </>
  )
}

interface AnswerSourcePanelProps {
  source: AnswerSource
  onClose: () => void
  onOpenDocument: (path: string) => void
}

export function AnswerSourcePanel({ source, onClose, onOpenDocument }: AnswerSourcePanelProps) {
  const { t } = useTranslation()
  const { width, setWidth, keep } = useSidePaneWidth(WIDTH_KEY, MIN_WIDTH, MAX_WIDTH)
  const [loaded, onPdfProblem] = useSourceDocument(source.path)
  const [found, setFound] = React.useState<Found>(LOOKING)
  const mark = React.useMemo(() => pdfPassage(source.quote), [source.quote])
  React.useEffect(() => setFound(LOOKING), [source.path, source.quote])
  const onMark = React.useCallback((page: number | null) => setFound(page === null ? { state: mark.isScan() ? 'scan' : 'missing' } : { state: 'found', page }), [mark])
  const panelRef = React.useRef<HTMLElement>(null)
  // Each statement that is opened brings the keyboard here
  React.useEffect(() => panelRef.current?.focus({ preventScroll: true }), [source])
  const titleId = React.useId()
  const name = fileNameOfPath(source.path)

  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || hasOpenOverlay()) return
    event.preventDefault()
    event.stopPropagation()
    onClose()
  }

  return (
    <aside
      ref={panelRef}
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      data-testid="answer-source"
      data-source-found={loaded.state === 'ready' ? found.state : loaded.state}
      style={{ '--answer-source-width': `${width ?? DEFAULT_WIDTH}px` } as React.CSSProperties}
      className={cn(
        'relative flex h-full w-[var(--answer-source-width)] min-w-0 shrink-0 flex-col gap-3 border-l border-subtle bg-background p-4 outline-none',
        // A narrow chat page: a sheet over the transcript, as the creation panel
        '@max-[899px]/chatpage:absolute @max-[899px]/chatpage:inset-y-0 @max-[899px]/chatpage:right-0 @max-[899px]/chatpage:z-20',
        '@max-[899px]/chatpage:w-[min(92%,var(--answer-source-width))] @max-[899px]/chatpage:shadow-modal-small',
      )}
    >
      <SidePaneEdge label={t('chat.source.resize')} min={MIN_WIDTH} max={MAX_WIDTH} onResize={setWidth} onResized={keep} className="@max-[899px]/chatpage:hidden" />
      <div className="flex shrink-0 items-center gap-2">
        <h2 id={titleId} className="min-w-0 flex-1 text-label-lg font-semibold text-foreground">{t('chat.source.title')}</h2>
        <IconButton tooltipSide="bottom" size="md" aria-label={t('common.close')} tooltip icon={<X className="size-4" />} onClick={onClose} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <FileText className="size-4 shrink-0 text-secondary" aria-hidden />
        <span className="min-w-0 flex-1 break-words text-label font-medium text-foreground" data-source-name="">{name}</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => onOpenDocument(source.path)}>{t('chat.source.open')}</Button>
      </div>
      <p className="sr-only" role="status">
        {found.state === 'found' ? (found.page ? t('chat.source.markedOnPage', { page: found.page }) : t('chat.source.marked')) : ''}
      </p>
      {(found.state === 'missing' || found.state === 'scan') && (
        <div className="flex shrink-0 gap-2 rounded-lg bg-info-tint p-3 text-label-sm text-foreground" role="alert" data-source-missing="">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
          <div className="min-w-0">
            <p>{found.state === 'scan' ? t('chat.source.scan') : t('chat.source.missing')}</p>
            <blockquote className="mt-1.5 break-words border-l-2 border-info pl-2">{source.quote}</blockquote>
          </div>
        </div>
      )}
      {loaded.state === 'loading' && <p className="text-label-sm text-secondary">{t('chat.source.loading')}</p>}
      {loaded.state === 'failed' && <p className="text-label-sm text-foreground" role="alert" data-source-failed="">{t(FAILED[loaded.words])}</p>}
      {loaded.state === 'ready' && loaded.document.kind === 'text' && <TextPassage text={loaded.document.text} quote={source.quote} name={name} onFound={setFound} />}
      {loaded.state === 'ready' && loaded.document.kind === 'pdf' && (
        <React.Suspense fallback={<p className="text-label-sm text-secondary">{t('chat.source.loading')}</p>}>
          <InlinePdfPreview
            fill
            data={loaded.document.data}
            name={name}
            maxWidth={MAX_WIDTH}
            mark={mark}
            onMark={onMark}
            onProblem={onPdfProblem}
            labels={{
              previous: t('chat.source.previous'),
              next: t('chat.source.next'),
              page: (page, pages) => t('chat.source.page', { page, pages }),
              loading: t('chat.source.loading'),
              failed: t('chat.source.failed'),
            }}
          />
        </React.Suspense>
      )}
    </aside>
  )
}
