/**
 * A knowledge file's inline preview on the Knowledge page (KB-1.3), under its row, for a Ready file whose type has one
 * (`knowledgePreviewKind`): its bytes come from `specs.knowledge.preview` through the platform client (object storage
 * takes no reads from browsers), always as an octet-stream, so the browser never draws them itself:
 *
 * - a PDF: one page at a time, drawn by pdf.js in this page (`@nexgile/ui/pdf/inline-preview`, loaded when first
 *   needed; no eval, no annotation links);
 * - an image: from a `blob:` address of its bytes, with its description (or name) as its alt text;
 * - Markdown: as elements, never HTML (the Ask the agent answer's reader: raw HTML shows as text, images as their alt
 *   text, links only `http`, `https` and `mailto`), at most PREVIEW_TEXT_MAX_CHARS characters;
 * - HTML: in WEB-13's isolated frame on the frames origin (no session, no cookies of the app, no API), with no
 *   sandbox token of its own: its scripts never run, its forms never submit, and its links never move this page.
 *
 * A scanned file and an image with text in it have the text of the page shown beside it (DRD-5.3, ScannedPages.tsx), also
 * when the page itself cannot be shown.
 *
 * A file over KNOWLEDGE_PREVIEW_MAX_BYTES is not requested. A refusal says why (too large, previews turned off) and
 * every failure offers the download; one that may pass offers Try again.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_PREVIEW_MAX_BYTES, knowledgePreviewKind, PlatformApiError, type KnowledgeFile, type KnowledgePreviewKind, type KnowledgeReadingNote, type KnowledgeReadingNoteCode, type KnowledgeScans, type PlatformClient } from '@nexgile/platform-client'
import { IsolatedFrame } from '@nexgile/ui/frames'
import type { PdfMark, PdfProblem } from '@nexgile/ui/pdf/inline-preview'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { platform } from '../../shell/platform'
import { SecondaryButton } from '../../pages/page-parts'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { ScannedPages } from './ScannedPages'

const InlinePdfPreview = lazyPart(() => import('@nexgile/ui/pdf/inline-preview'))

/** The Markdown and HTML a preview shows at most: the rest is the download's. */
export const PREVIEW_TEXT_MAX_CHARS = 200_000

/** Whether the row offers Preview: a Ready file of a type that has one, whose bytes are here (SRC-11). */
export function previewOffered(file: Pick<KnowledgeFile, 'status' | 'contentType' | 'atSource'>): boolean {
  return file.status === 'ready' && !file.atSource && knowledgePreviewKind(file.contentType) !== null
}

const SCAN_NOTES: ReadonlySet<KnowledgeReadingNoteCode> = new Set(['waiting_pages', 'recognised_pages', 'unsure_pages', 'unread_pages', 'corrected_pages'])

/** Whether something is known of the file's scanned pages, or of text in an image: a photo without any has no such note. */
export function hasScans(file: Pick<KnowledgeFile, 'readingReport'>): boolean {
  return (file.readingReport ?? []).some((note) => SCAN_NOTES.has(note.code))
}

/** Why a preview could not be shown. */
export type PreviewProblem = 'too_large' | 'disabled' | 'failed' | 'gone' | PdfProblem

/** The problem of an answer that is not 200, from its status and error code. */
export function previewProblemOf(status: number, code: string | undefined): PreviewProblem {
  if (status === 413) return 'too_large'
  if (status === 403 && code === 'feature_disabled') return 'disabled'
  if (status === 404 || status === 410) return 'gone'
  return 'failed'
}

type Loaded = { state: 'loading' } | { state: 'ready'; bytes: Uint8Array } | { state: 'problem'; problem: PreviewProblem }

/** What the preview needs of the platform client: `download` of `specs.knowledge.preview`, and `call` for the scanned pages. */
export type KnowledgePreviewClient = Pick<PlatformClient, 'download' | 'call'>

/**
 * A version's bytes for the preview, read by the platform client through the person's session (its CSRF, its retries
 * of a gateway error and its sign-in on a 401): a refusal becomes its problem; an abort is thrown.
 */
export async function loadPreview(client: Pick<KnowledgePreviewClient, 'download'>, orgId: string, fileId: string, version: number, signal: AbortSignal): Promise<Loaded> {
  try {
    const res = await client.download('specs.knowledge.preview', { params: { orgId, fileId, version } }, { signal })
    return { state: 'ready', bytes: new Uint8Array(await res.arrayBuffer()) }
  } catch (error) {
    if (signal.aborted) throw error
    return { state: 'problem', problem: error instanceof PlatformApiError ? previewProblemOf(error.status, error.code) : 'failed' }
  }
}

export interface KnowledgePreviewProps {
  orgId: string
  /** The platform client (a test passes its own). */
  client?: KnowledgePreviewClient
  file: Pick<KnowledgeFile, 'id' | 'name' | 'contentType' | 'sizeBytes' | 'currentVersion' | 'description' | 'readingReport'>
  /** The version's download (the page's own link), offered when the preview cannot show it. */
  downloadHref: string
  locale: string
  /** DRD-5.3: whether the person may correct the text of a scanned page, who did, and what follows once it is stored. */
  canManage?: boolean
  person?(userId: string | null): string
  onCorrected?(): void
  /** TRC-6: the page of a PDF that is shown first, and a sentence to mark on it. */
  startPage?: number | null
  mark?: PdfMark | null
  onMark?(page: number | null): void
  /** Why the file cannot be shown. */
  onProblem?(problem: PreviewProblem): void
}

const NOBODY = () => ''
const NOTHING = () => undefined

export function KnowledgePreview({ orgId, client = platform, file, downloadHref, locale, canManage = false, person = NOBODY, onCorrected = NOTHING, startPage = null, mark = null, onMark, onProblem }: KnowledgePreviewProps) {
  const { t } = useTranslation()
  const kind = knowledgePreviewKind(file.contentType)
  const tooLarge = file.sizeBytes > KNOWLEDGE_PREVIEW_MAX_BYTES
  const [loaded, setLoaded] = useState<Loaded>(tooLarge ? { state: 'problem', problem: 'too_large' } : { state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const fileId = file.id
  const version = file.currentVersion

  useEffect(() => {
    if (tooLarge || !kind) return
    const abort = new AbortController()
    setLoaded({ state: 'loading' })
    loadPreview(client, orgId, fileId, version, abort.signal)
      .then((out) => {
        if (!abort.signal.aborted) setLoaded(out)
      })
      .catch(() => {
        if (!abort.signal.aborted) setLoaded({ state: 'problem', problem: 'failed' })
      })
    return () => abort.abort()
  }, [client, orgId, fileId, version, tooLarge, kind, attempt])

  // the scanned pages, read again when the notes about them change (text recognition goes on, or somebody corrected one)
  const [page, setPage] = useState(startPage ?? 1)
  const [scans, setScans] = useState<KnowledgeScans | null>(null)
  const scanned = hasScans(file)
  const notes = file.readingReport?.map((note) => `${note.code}:${note.count}`).join()
  useEffect(() => {
    if (!scanned) return setScans(null)
    let live = true
    client.call('specs.knowledge.pages.list', { params: { orgId, fileId } }).then(
      (answer) => live && setScans(answer.version === version && answer.pages.length > 0 ? answer : null),
      // the page itself is still there to see
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [client, orgId, fileId, version, scanned, notes])

  const problem = loaded.state === 'problem' ? loaded.problem : null
  useEffect(() => {
    if (problem) onProblem?.(problem)
  }, [problem, onProblem])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const onPdfProblem = useCallback((why: PdfProblem) => setLoaded({ state: 'problem', problem: why }), [])
  const label = t('specs.knowledge.preview.regionOf', { name: file.name })
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-2" aria-label={label} data-knowledge-preview={kind ?? ''} data-knowledge-preview-state={loaded.state}>
      <div className={scans ? 'grid min-w-0 gap-4 lg:grid-cols-2' : 'contents'}>
        <div className={scans ? 'flex min-w-0 flex-col gap-2' : 'contents'}>
          {loaded.state === 'loading' && (
            <LoadingStatus data-knowledge-preview-loading="">{t('specs.knowledge.preview.loading')}</LoadingStatus>
          )}
          {loaded.state === 'problem' && <Problem problem={loaded.problem} downloadHref={downloadHref} name={file.name} onRetry={retry} />}
          {loaded.state === 'ready' && kind && <PreviewBody kind={kind} bytes={loaded.bytes} file={file} downloadHref={downloadHref} locale={locale} page={page} onPage={setPage} mark={mark} {...(onMark ? { onMark } : {})} onPdfProblem={onPdfProblem} />}
        </div>
        {scans && (
          <ScannedPages
            orgId={orgId}
            file={file}
            scans={scans}
            page={page}
            canManage={canManage}
            client={client}
            locale={locale}
            person={person}
            onPage={setPage}
            onChanged={(scan) => setScans((s) => s && { ...s, pages: s.pages.map((p) => (p.page === scan.page ? scan : p)) })}
            onStored={onCorrected}
          />
        )}
      </div>
    </section>
  )
}

function Problem({ problem, downloadHref, name, onRetry }: { problem: PreviewProblem; downloadHref: string; name: string; onRetry(): void }) {
  const { t } = useTranslation()
  const words = {
    too_large: t('specs.knowledge.preview.tooLarge'),
    disabled: t('specs.knowledge.preview.off'),
    gone: t('specs.knowledge.preview.gone'),
    failed: t('specs.knowledge.preview.failed'),
    locked: t('specs.knowledge.preview.locked'),
    unreadable: t('specs.knowledge.preview.pdfFailed'),
  }[problem]
  return (
    <div className="flex flex-wrap items-center gap-2" data-knowledge-preview-problem={problem}>
      <p className="text-label-sm" role={problem === 'failed' ? 'alert' : undefined}>
        {words}
      </p>
      {problem !== 'gone' && (
        <a href={downloadHref} className="text-label-sm underline underline-offset-2" aria-label={t('specs.knowledge.preview.downloadOf', { name })} data-knowledge-preview-download="">
          {t('specs.knowledge.versions.download')}
        </a>
      )}
      {problem === 'failed' && (
        <SecondaryButton onClick={onRetry} data-knowledge-preview-retry="">
          {t('specs.knowledge.preview.retry')}
        </SecondaryButton>
      )}
    </div>
  )
}

/**
 * The encoding a text is shown in: that of its byte order mark, UTF-8 where it is valid, the one its reading report
 * names (`encoding_guessed`), or the one a web page names itself.
 */
function encodingOf(bytes: Uint8Array, report: readonly KnowledgeReadingNote[] | undefined): TextDecoder {
  const mark = (bytes[0]! << 8) | bytes[1]!
  if (mark === 0xfffe || mark === 0xfeff) return new TextDecoder(mark === 0xfffe ? 'utf-16le' : 'utf-16be')
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    const label = report?.find((note) => note.code === 'encoding_guessed')?.places[0] ?? /<meta\b[^>]*?\bcharset\s*=\s*["']?\s*([\w:.-]+)/i.exec(new TextDecoder().decode(bytes.subarray(0, 4_096)))?.[1]
    try {
      return new TextDecoder(label)
    } catch {
      // a name this browser does not know
    }
  }
  return new TextDecoder()
}

/** A text's first PREVIEW_TEXT_MAX_CHARS characters, and whether it was cut. */
export function previewText(bytes: Uint8Array, report?: readonly KnowledgeReadingNote[]): { text: string; cut: boolean } {
  const all = encodingOf(bytes, report).decode(bytes)
  return all.length > PREVIEW_TEXT_MAX_CHARS ? { text: all.slice(0, PREVIEW_TEXT_MAX_CHARS), cut: true } : { text: all, cut: false }
}

export interface PreviewBodyProps extends Pick<KnowledgePreviewProps, 'file' | 'downloadHref' | 'locale'> {
  kind: KnowledgePreviewKind
  bytes: Uint8Array
  /** The page of a PDF. */
  page?: number
  onPage?(page: number): void
  /** TRC-6: a sentence of a PDF to show and mark, and on which page it is; null: no page has it. */
  mark?: PdfMark | null
  onMark?(page: number | null): void
  onPdfProblem?(problem: PdfProblem): void
}

export function PreviewBody({ kind, bytes, file, downloadHref, locale, page, onPage, mark = null, onMark, onPdfProblem }: PreviewBodyProps) {
  const { t } = useTranslation()
  if (kind === 'image') return <ImagePreview bytes={bytes} contentType={file.contentType} alt={file.description?.trim() || file.name} />
  if (kind === 'pdf') {
    return (
      <Suspense fallback={<LoadingStatus>{t('specs.knowledge.preview.loading')}</LoadingStatus>}>
        <InlinePdfPreview
          data={bytes}
          name={file.name}
          {...(page && onPage ? { page, onPage } : {})}
          mark={mark}
          {...(onMark ? { onMark } : {})}
          {...(onPdfProblem ? { onProblem: onPdfProblem } : {})}
          labels={{
            previous: t('specs.knowledge.preview.pdfPrevious'),
            next: t('specs.knowledge.preview.pdfNext'),
            page: (n, pages) => t('specs.knowledge.preview.pdfPage', { page: formatNumber(n, { locale }), pages: formatNumber(pages, { locale }) }),
            loading: t('specs.knowledge.preview.loading'),
            failed: t('specs.knowledge.preview.pdfFailed'),
          }}
        />
      </Suspense>
    )
  }
  const { text, cut } = previewText(bytes, file.readingReport)
  const note = cut ? (
    <p className="text-label-sm text-foreground/70" data-knowledge-preview-cut="">
      {t('specs.knowledge.preview.cut', { count: formatNumber(PREVIEW_TEXT_MAX_CHARS, { locale }) })}{' '}
      <a href={downloadHref} className="underline underline-offset-2">
        {t('specs.knowledge.versions.download')}
      </a>
    </p>
  ) : null
  if (kind === 'markdown') {
    return (
      <>
        {/* Focusable, so a keyboard scrolls a long file (axe: scrollable-region-focusable) */}
        <div className="max-h-[640px] overflow-auto text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} data-knowledge-preview-markdown="">
          <AnswerMarkdown text={text} citations={[]} place={null} />
        </div>
        {note}
      </>
    )
  }
  return (
    <>
      <HtmlPreview html={text} title={t('specs.knowledge.preview.frameTitle', { name: file.name })} />
      {note}
    </>
  )
}

/** The HTML in WEB-13's isolated frame: the frames host is installed first, as the shared app does (WorkspaceAppPage). */
function HtmlPreview({ html, title }: { html: string; title: string }) {
  // Before the frame's first render, which reads the host: a frame drawn without it would be a `srcdoc` frame of this page
  useState(() => ensureWebFrames({ crash: webCrashReporter }))
  return (
    <IsolatedFrame
      html={html}
      // no token of its own: in the web the frame keeps only what its host needs to run, never the page's origin
      sandbox=""
      scripts={false}
      title={title}
      className="h-[480px] w-full rounded-md border border-border bg-paper"
      component="KnowledgePreview"
      data-knowledge-preview-frame=""
    />
  )
}

function ImagePreview({ bytes, contentType, alt }: { bytes: Uint8Array; contentType: string; alt: string }) {
  const { t } = useTranslation()
  const url = useMemo(() => URL.createObjectURL(new Blob([bytes as BlobPart], { type: contentType })), [bytes, contentType])
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  const [broken, setBroken] = useState<string | null>(null)
  if (broken === url) return <p className="text-label-sm text-foreground/70" data-knowledge-preview-broken="">{t('specs.knowledge.preview.imageFailed')}</p>
  return <img src={url} alt={alt} onError={() => setBroken(url)} className="max-h-[480px] max-w-full self-start rounded-md object-contain" data-knowledge-preview-image="" />
}
