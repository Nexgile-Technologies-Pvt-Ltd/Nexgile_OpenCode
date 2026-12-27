/**
 * InlinePdfPreview - one page of a PDF at a time, inside a page (KB-1.3's knowledge previews), with Previous and Next.
 *
 * pdf.js (react-pdf) draws the page in this page's origin with the app's options (`pdfDocumentOptions`: no eval in
 * the web app), as PDFPreviewOverlay does. The text layer is drawn, so the words can be selected and read by assistive
 * technology; the annotation layer is not, so a link inside a PDF never becomes a link of the app. The caller gives the
 * words (`labels`), so the strings stay with the page that shows it.
 *
 * TRC-6: with `mark`, a sentence is looked for in the text of the pages it can be on, the page that has it is shown, and
 * its words are marked in the text layer: with a colour and a line under them. The caller finds it in the pieces of text
 * pdf.js gives (`find`), and hears on which page it is, or that no page has it (`onMark`). The words can be in several
 * places of the page (`PdfMarkPlace.more`): an answer names two sentences of a contract.
 */
import * as React from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import { markedPieces } from '../../lib/passage'
import { pdfDocumentOptions } from '../../lib/pdf-options'
import { cn } from '../../lib/utils'
import 'react-pdf/dist/Page/TextLayer.css'

// Configure pdf.js worker using Vite's ?url import for cross-platform dev/prod compatibility
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker

type PdfDocument = Parameters<NonNullable<React.ComponentProps<typeof Document>['onLoadSuccess']>>[0]

export interface InlinePdfPreviewLabels {
  previous: string
  next: string
  /** "Page 3 of 80". */
  page(page: number, pages: number): string
  loading: string
  /** The document could not be read. */
  failed: string
}

/** Where the words to mark begin and end: the piece of text, and the character in it. */
export interface PdfMarkStretch {
  start: { piece: number; at: number }
  end: { piece: number; at: number }
}

/** The first stretch, and those after it. */
export interface PdfMarkPlace extends PdfMarkStretch {
  more?: readonly PdfMarkStretch[]
}

export interface PdfMark {
  /** Looks for the words in the pieces of text of a page, or of two pages after each other. */
  find(pieces: readonly string[]): PdfMarkPlace | null
  /** The first and the last page it can be on; without them, every page is looked through. */
  from: number | null
  to: number | null
}

export interface InlinePdfPreviewProps {
  /** The PDF's bytes (copied before pdf.js takes them). */
  data: Uint8Array
  labels: InlinePdfPreviewLabels
  /** The document's name, for the region's label. */
  name: string
  /** Widest the page is drawn, in CSS pixels (default 720). */
  maxWidth?: number
  /** The page shown, for a caller that shows something about it beside it; `onPage` is told when another one is asked for. */
  page?: number
  onPage?(page: number): void
  /** Words to show and mark; keep the same object while they are the same. */
  mark?: PdfMark | null
  onMark?(page: number | null): void
  /** Why the document cannot be shown: it opens only with a password, or it could not be read. */
  onProblem?(problem: PdfProblem): void
  /** Take the height of the box it stands in (a column of its own) in place of 640 px at most. */
  fill?: boolean
}

export type PdfProblem = 'locked' | 'unreadable'

const HTML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escaped = (text: string) => text.replace(/[&<>"]/g, sign => HTML[sign]!)
/** The words under it are the page's own picture: the colour lets them through, and the line stands without it. */
const MARK_CLASS = 'rounded-none border-b-2 border-info bg-info/30 text-transparent'

interface Marked extends PdfMarkPlace {
  page: number
}

/** The parts of a piece of text that are marked, as characters of it. */
const markedParts = (place: PdfMarkPlace, piece: number, length: number): { start: number; end: number }[] =>
  [place, ...(place.more ?? [])].flatMap(({ start, end }) =>
    piece < start.piece || piece > end.piece ? [] : [{ start: piece === start.piece ? start.at : 0, end: piece === end.piece ? end.at : length }])

/** The first page from `mark.from` on that has the words, also when they go on over the end of the page; null when none has. */
async function markedPage(pdf: PdfDocument, mark: PdfMark, isLive: () => boolean): Promise<Marked | null> {
  const textOf = async (page: number) => (await (await pdf.getPage(page)).getTextContent()).items.map(item => ('str' in item ? item.str : ''))
  const last = Math.min(mark.to ?? pdf.numPages, pdf.numPages)
  let before: string[] = []
  for (let page = Math.max(1, mark.from ?? 1); page <= last && isLive(); page++) {
    const pieces = await textOf(page)
    const place = mark.find(pieces)
    if (place) return { page, ...place }
    const over = before.length > 0 ? mark.find([...before, ...pieces]) : null
    if (over && over.start.piece < before.length) return { page: page - 1, ...over }
    before = pieces
  }
  return null
}

export default function InlinePdfPreview({ data, labels, name, maxWidth = 720, page: asked, onPage, mark = null, onMark, onProblem, fill = false }: InlinePdfPreviewProps) {
  const box = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(maxWidth)
  const [pages, setPages] = React.useState(0)
  const [own, setOwn] = React.useState(1)
  const page = Math.min(asked ?? own, pages || 1)
  const setPage = onPage ?? setOwn
  const [failed, setFailed] = React.useState(false)
  const [pdf, setPdf] = React.useState<PdfDocument | null>(null)
  const [marked, setMarked] = React.useState<Marked | null>(null)
  const scroll = React.useRef<HTMLDivElement>(null)
  const told = React.useRef({ setPage, onMark })
  told.current = { setPage, onMark }
  // pdf.js moves the buffer to its worker: it gets a copy, made once per document (react-pdf compares with ===)
  const file = React.useMemo(() => ({ data: data.slice() }), [data])

  React.useEffect(() => {
    const el = box.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      const w = Math.floor(entries[0]?.contentRect.width ?? maxWidth)
      if (w > 0) setWidth(Math.min(w, maxWidth))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [maxWidth])

  React.useEffect(() => {
    setMarked(null)
    if (!pdf || !mark) return
    let isLive = true
    const done = (found: Marked | null) => {
      if (!isLive) return
      setMarked(found)
      if (found) told.current.setPage(found.page)
      told.current.onMark?.(found?.page ?? null)
    }
    // a page whose text cannot be read is a page without the words
    markedPage(pdf, mark, () => isLive).then(done, () => done(null))
    return () => {
      isLive = false
    }
  }, [pdf, mark])

  const isMarked = marked?.page === page
  const withMark = React.useCallback(
    ({ str, itemIndex }: { str: string; itemIndex: number }) => {
      const parts = isMarked && marked ? markedParts(marked, itemIndex, str.length) : []
      return markedPieces(str, parts).map(piece => (piece.marked ? `<mark class="${MARK_CLASS}" data-pdf-mark="">${escaped(piece.text)}</mark>` : escaped(piece.text))).join('')
    },
    [isMarked, marked],
  )
  const showMark = () => {
    const [view, at] = [scroll.current, scroll.current?.querySelector('[data-pdf-mark]')]
    if (view && at) view.scrollTop += at.getBoundingClientRect().top - view.getBoundingClientRect().top - view.clientHeight / 3
  }

  const fail = (problem: PdfProblem) => {
    setFailed(true)
    onProblem?.(problem)
  }

  if (failed) return <p className="text-sm text-destructive" role="alert" data-pdf-preview-error="">{labels.failed}</p>
  return (
    <div ref={box} className={cn('flex w-full flex-col gap-2', fill && 'min-h-0 flex-1')} role="region" aria-label={name} data-pdf-preview="" data-pdf-pages={pages || undefined} data-pdf-page={pages ? page : undefined}>
      {pages > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <button type="button" className="rounded-md border border-border px-2 py-1 disabled:opacity-50" onClick={() => setPage(Math.max(1, page - 1))} disabled={page <= 1} data-pdf-previous="">
            {labels.previous}
          </button>
          <span className="tabular-nums" aria-live="polite" data-pdf-page-label="">{labels.page(page, pages)}</span>
          <button type="button" className="rounded-md border border-border px-2 py-1 disabled:opacity-50" onClick={() => setPage(Math.min(pages, page + 1))} disabled={page >= pages} data-pdf-next="">
            {labels.next}
          </button>
        </div>
      )}
      {/* Focusable, so a keyboard scrolls a page taller or wider than the box (axe: scrollable-region-focusable) */}
      <div className={cn('overflow-auto rounded-md border border-border bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent', fill ? 'min-h-0' : 'max-h-[640px]')} tabIndex={0} ref={scroll} data-pdf-scroll="">
        <Document
          file={file}
          options={pdfDocumentOptions()}
          onLoadSuccess={document => {
            setPages(document.numPages)
            setOwn(1)
            setPdf(document)
          }}
          onLoadError={() => fail('unreadable')}
          onSourceError={() => fail('unreadable')}
          // else react-pdf asks with the browser's own dialog, in English, and again after Cancel
          onPassword={() => fail('locked')}
          loading={<p className="p-3 text-sm text-foreground/70">{labels.loading}</p>}
          error={<p className="p-3 text-sm text-destructive">{labels.failed}</p>}
        >
          {pages > 0 && <Page pageNumber={page} width={width} renderTextLayer renderAnnotationLayer={false} {...(mark ? { customTextRenderer: withMark, onRenderTextLayerSuccess: showMark } : {})} loading={<p className="p-3 text-sm text-foreground/70">{labels.loading}</p>} />}
        </Document>
      </div>
    </div>
  )
}
