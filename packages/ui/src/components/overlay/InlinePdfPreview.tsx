/**
 * InlinePdfPreview - one page of a PDF at a time, inside a page (KB-1.3's knowledge previews), with Previous and Next.
 *
 * pdf.js (react-pdf) draws the page in this page's origin with the app's options (`pdfDocumentOptions`: no eval in
 * the web app), as PDFPreviewOverlay does. The text layer is drawn, so the words can be selected and read by assistive
 * technology; the annotation layer is not, so a link inside a PDF never becomes a link of the app. The caller gives the
 * words (`labels`), so the strings stay with the page that shows it.
 */
import * as React from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import { pdfDocumentOptions } from '../../lib/pdf-options'
import 'react-pdf/dist/Page/TextLayer.css'

// Configure pdf.js worker using Vite's ?url import for cross-platform dev/prod compatibility
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = pdfjsWorker

export interface InlinePdfPreviewLabels {
  previous: string
  next: string
  /** "Page 3 of 80". */
  page(page: number, pages: number): string
  loading: string
  /** The document could not be read. */
  failed: string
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
}

export default function InlinePdfPreview({ data, labels, name, maxWidth = 720, page: asked, onPage }: InlinePdfPreviewProps) {
  const box = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(maxWidth)
  const [pages, setPages] = React.useState(0)
  const [own, setOwn] = React.useState(1)
  const page = Math.min(asked ?? own, pages || 1)
  const setPage = onPage ?? setOwn
  const [failed, setFailed] = React.useState(false)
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

  if (failed) return <p className="text-sm text-destructive" role="alert" data-pdf-preview-error="">{labels.failed}</p>
  return (
    <div ref={box} className="flex w-full flex-col gap-2" role="region" aria-label={name} data-pdf-preview="" data-pdf-pages={pages || undefined} data-pdf-page={pages ? page : undefined}>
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
      <div className="max-h-[640px] overflow-auto rounded-md border border-border bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} data-pdf-scroll="">
        <Document
          file={file}
          options={pdfDocumentOptions()}
          onLoadSuccess={({ numPages }) => {
            setPages(numPages)
            setOwn(1)
          }}
          onLoadError={() => setFailed(true)}
          onSourceError={() => setFailed(true)}
          loading={<p className="p-3 text-sm text-foreground/70">{labels.loading}</p>}
          error={<p className="p-3 text-sm text-destructive">{labels.failed}</p>}
        >
          {pages > 0 && <Page pageNumber={page} width={width} renderTextLayer renderAnnotationLayer={false} loading={<p className="p-3 text-sm text-foreground/70">{labels.loading}</p>} />}
        </Document>
      </div>
    </div>
  )
}
